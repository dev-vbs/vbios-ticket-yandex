use v5.14;
use utf8;
use Test::More;

open my $source_fh, '<:encoding(UTF-8)', 'server/app/lib/Core/User.pm' or die $!;
my $source = do { local $/; <$source_fh> };

{
    package Test::PhoneCache;
    sub new { bless { values => {}, counts => {} }, shift }
    sub increment {
        my ($self, $key) = @_;
        return ++$self->{counts}{$key};
    }
    sub set_json {
        my ($self, $key, $value) = @_;
        $self->{values}{$key} = $value;
        return 1;
    }
    sub get_json { $_[0]->{values}{$_[1]} }
    sub delete {
        my ($self, $key) = @_;
        delete $self->{values}{$key};
        delete $self->{counts}{$key};
        return 1;
    }
}

{
    package Test::PhoneLogins;
    sub new { bless { existing => $_[1], added => [] }, $_[0] }
    sub id { $_[0]->{existing} }
    sub add {
        my ($self, %args) = @_;
        push @{ $self->{added} }, \%args;
        return 1;
    }
}

{
    package Test::PhoneAccount;
    sub get_user_id { $_[0]->{user_id} }
}

{
    package Test::PhoneServers;
    sub new { bless { servers => [] }, shift }
    sub list_by_transport { @{ $_[0]->{servers} || [] } }
}

{
    package Test::PhoneHttp;
    sub new { bless {}, shift }
    sub post {
        my ($self, $url, %args) = @_;
        $self->{url} = $url;
        $self->{args} = \%args;
        return $self->{response};
    }
}

{
    package Test::PhoneUser;
    sub id { 42 }
    sub cache { $_[0]->{test_cache} }
    sub logins { $_[0]->{test_logins} }
    sub random_string { '1' x $_[0] }
    sub sha256_hex { 'test-hash-' . $_[0] }
    sub srv {
        my ($self, $name) = @_;
        return $self->{test_servers} if $name eq 'server';
        return $self->{test_http} if $name eq 'Transport::Http';
        die "Unexpected service: $name";
    }
}

for my $method (qw(phone_verification_send phone_verification_check phone_verification_cancel)) {
    my ($implementation) = $source =~ /^(sub \Q$method\E \{.*?^\})/ms;
    die "Missing Core::User::$method" unless $implementation;
    eval "package Test::PhoneUser;\n$implementation";
    die $@ if $@;
}

sub new_user {
    my (%args) = @_;
    return bless {
        test_cache => $args{cache} || Test::PhoneCache->new,
        test_logins => $args{logins} || Test::PhoneLogins->new,
        test_servers => $args{servers} || Test::PhoneServers->new,
        test_http => $args{http} || Test::PhoneHttp->new,
    }, 'Test::PhoneUser';
}

subtest 'code verification stores the phone only after a valid code' => sub {
    my $cache = Test::PhoneCache->new;
    $cache->set_json('vbios:phone:pending:42', { phone => '79998887766', code => '012345' }, 600);
    my $logins = Test::PhoneLogins->new;
    my $user = new_user(cache => $cache, logins => $logins);

    my $bad = $user->phone_verification_check('999999');
    is($bad->{reason}, 'invalid_code', 'rejects an incorrect verification code');
    is(scalar @{ $logins->{added} }, 0, 'does not save the number after a bad code');

    my $good = $user->phone_verification_check('012345');
    ok($good->{ok}, 'accepts the correct code including leading zero');
    is($good->{phone}, '79998887766', 'returns normalized verified number');
    is_deeply($logins->{added}, [{ login => '79998887766', type => 'phone' }], 'adds phone login after verification');
    ok(!defined $cache->get_json('vbios:phone:pending:42'), 'removes the pending code after success');
};

subtest 'verification rejects invalid, expired, reused and over-attempted codes' => sub {
    my $user = new_user;
    is($user->phone_verification_check('12ab56')->{reason}, 'invalid_code', 'requires six digits');
    is($user->phone_verification_check('123456')->{reason}, 'expired', 'rejects missing or expired code');

    my $cache = Test::PhoneCache->new;
    $cache->set_json('vbios:phone:pending:42', { phone => '79998887766', code => '123456' }, 600);
    my $user_with_cache = new_user(cache => $cache);
    for (1 .. 5) {
        is($user_with_cache->phone_verification_check('000000')->{reason}, 'invalid_code', 'wrong code remains retryable within the limit');
    }
    is($user_with_cache->phone_verification_check('000000')->{reason}, 'too_many_attempts', 'sixth attempt expires the code');
};

subtest 'sending code uses only the enabled named HTTP server and rate limits requests' => sub {
    my $server = {
        name => 'SMS хостинг',
        host => 'https://sms.example.test/shm-notify',
        settings => { headers => { Authorization => 'Bearer test-secret' } },
    };
    my $servers = bless { servers => [$server] }, 'Test::PhoneServers';
    my $http = bless { response => { http_code => 200, body => { ok => 1 } } }, 'Test::PhoneHttp';
    my $cache = Test::PhoneCache->new;
    my $user = new_user(cache => $cache, servers => $servers, http => $http);

    my $sent = $user->phone_verification_send('+7 (999) 888-77-66', 'SMS хостинг');
    ok($sent->{ok}, 'sends code to configured SMS endpoint');
    is($http->{url}, 'https://sms.example.test/shm-notify', 'uses configured server host');
    is($http->{args}{content}{phone}, '79998887766', 'sends normalized phone');
    is($http->{args}{content}{action}, 'send_verification_code', 'uses documented gateway action');
    like($http->{args}{content}{code}, qr/^\d{6}$/, 'generates six digit code');
    is($http->{args}{headers}{Authorization}, 'Bearer test-secret', 'uses server-managed authorization headers');

    my $again = $user->phone_verification_send('79998887766', 'SMS хостинг');
    is($again->{reason}, 'rate_limited', 'prevents immediate repeat sends');
};

subtest 'sending fails closed for unavailable server or rejected gateway response' => sub {
    my $missing = new_user;
    is($missing->phone_verification_send('79998887766', 'SMS хостинг')->{reason}, 'server_not_found', 'requires a matching enabled HTTP server');

    my $server = { name => 'SMS хостинг', host => 'http://sms.example.test/shm-notify' };
    my $servers = bless { servers => [$server] }, 'Test::PhoneServers';
    my $http = bless { response => { http_code => 503, body => 'unavailable' } }, 'Test::PhoneHttp';
    my $user = new_user(servers => $servers, http => $http);
    is($user->phone_verification_send('79998887766', 'SMS хостинг')->{reason}, 'sms_delivery_failed', 'does not accept an upstream failure');
};

subtest 'phone numbers already owned by another account cannot be claimed' => sub {
    my $logins = Test::PhoneLogins->new(bless({ user_id => 9 }, 'Test::PhoneAccount'));
    my $user = new_user(logins => $logins);
    is($user->phone_verification_send('79998887766', 'SMS хостинг')->{reason}, 'phone_in_use', 'does not send a code for another account phone');

    my $cache = Test::PhoneCache->new;
    $cache->set_json('vbios:phone:pending:42', { phone => '79998887766', code => '123456' }, 600);
    my $check = new_user(cache => $cache, logins => $logins);
    is($check->phone_verification_check('123456')->{reason}, 'phone_in_use', 'does not link phone owned by another account');
};

subtest 'cancelling clears verification state without bypassing SMS rate limits' => sub {
    my $cache = Test::PhoneCache->new;
    $cache->set_json('vbios:phone:pending:42', { phone => '79998887766', code => '123456' }, 600);
    $cache->{counts}{'vbios:phone:pending:42:attempts'} = 2;
    $cache->{counts}{'vbios:phone:send:42'} = 1;
    my $user = new_user(cache => $cache);

    ok($user->phone_verification_cancel, 'cancellation completes');
    ok(!defined $cache->get_json('vbios:phone:pending:42'), 'deletes pending phone and code');
    ok(!defined $cache->{counts}{'vbios:phone:pending:42:attempts'}, 'clears verification attempts');
    is($cache->{counts}{'vbios:phone:send:42'}, 1, 'keeps send cooldown to prevent abuse');
};

done_testing();
