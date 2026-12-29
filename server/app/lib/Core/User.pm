package Core::User;

use v5.14;

use parent 'Core::Base', 'Core::User::Passwd', 'Core::User::Auth';
use Core::Base;
use Core::Utils qw(
    switch_user
    is_email
    now
    decode_json
    add_date_time
    hash_merge
    add_period
    round
    pluck
    random_string
    sha256_hex
);
use Core::User::Captcha qw(
    gen_captcha
    verify_captcha
);
use Core::Const;

use MIME::Base32;

sub table { return 'users' };

# Cookie-based OAuth sessions must be revoked on the server: HttpOnly cookies
# cannot be removed by the cabinet's JavaScript.
sub logout_api {
    my $self = shift;
    my %headers = Core::Utils::parse_headers();
    my $session = SHM::validate_session(
        session_id => $headers{HTTP_SESSION_ID} || get_cookies('session_id'),
    );
    $session->delete if $session;
    require CGI::Cookie;
    my $cookie = CGI::Cookie->new(
        -name => 'session_id', -value => '', -path => '/',
        -httponly => 1, -samesite => 'Lax', -expires => '-1d',
    );
    return { msg => 'Logged out', session_cookie => $cookie->as_string } if $ENV{SHM_TEST};
    Core::Utils::print_header(cookie => $cookie);
    Core::Utils::print_json({ msg => 'Logged out' });
    exit 0;
}

sub structure {
    return {
        user_id => {
            type => 'number',
            key => 1,
            title => 'id пользователя',
        },
        partner_id => {
            type => 'number',
            hide_for_user => 1,
            title => 'id партнера',
            use_for_stats => 1,
            stats_mode => 'inc',
            stats_use_when_add => 1,
        },
        login => {
            type => 'text',
            title => 'логин',
            default => '',
            description => 'логин для авторизации',
        },
        password => {
            type => 'text',
            hide_for_user => 1,
            title => 'пароль',
            description => 'пароль пользователя',
        },
        type => {
            type => 'number',
            default => 0,
            hide_for_user => 1,
            enum => [0,1,2],
            title => 'тип пользователя',
            description => '0 - физ, 1 - юр, 2 - ип',
        },
        created => {
            type => 'now',
            title => 'дата создания',
            use_for_stats => 1,
            stats_mode => 'inc',
            stats_use_when_add => 1,
        },
        last_login => {
            type => 'date',
            title => 'дата последнего входа',
        },
        discount => {
            type => 'number',
            default => 0,
            title => 'персональная скидка',
        },
        balance => {
            type => 'number',
            default => 0,
            title => 'баланс',
        },
        credit => {
            type => 'number',
            default => 0,
            title => 'сумма кредита',
        },
        comment => {
            type => 'text',
            hide_for_user => 1,
            title => 'комментарии',
        },
        dogovor => {
            type => 'text',
            title => 'договор',
        },
        block => {
            type => 'number',
            default => 0,
            hide_for_user => 1,
            enum => [0,1],
            title => 'флаг блокировки',
            description => '0 - активен, 1 - заблокирован',
        },
        gid => {
            type => 'number',
            default => 2,
            hide_for_user => 1,
            title => 'группа',
            description => 'ссылка на user_groups.gid. По умолчанию 2 (обычные пользователи). 1 - системная группа админов',
        },
        perm_credit => {
            type => 'number',
            default => 0,
            hide_for_user => 1,
            enum => [0,1],
            title => 'флаг постоянного кредита',
        },
        full_name => {
            type => 'text',
            allow_update_by_user => 1,
            title => 'наименование клиента',
            description => 'произвольное значение',
        },
        can_overdraft => {
            type => 'number',
            default => 0,
            hide_for_user => 1,
            enum => [0,1],
            title => 'флаг разрешения ухода в минус',
            description => '1 - разрешено уходить в минус',
        },
        bonus => {
            type => 'number',
            default => 0,
            title => 'бонусы',
        },
        # Виртуальное поле для обратной совместимости со старой колонкой users.phone.
        # Реальные номера хранятся в accounts (тип 'phone'), см. set()/get_phone()/phones().
        phone => {
            type => 'text',
            allow_update_by_user => 1,
            title => 'номер телефона',
        },
        verified => {
            type => 'number',
            default => 0,
            hide_for_user => 1,
            enum => [0,1],
            title => 'флаг проверки клиента',
        },
        create_act => {
            type => 'number',
            default => 1,
            hide_for_user => 1,
            enum => [0,1],
            title => 'создавать акты',
        },
        settings => {
            type => 'json',
            value => {},
            hide_for_user => 1,
            title => 'настройки клиента',
        },
    };
}

sub init {
    my $self = shift;
    my %args = (
        @_,
    );

    unless ( $self->{user_id} ) {
        $self->{user_id} = $self->user_id;
    }

    return $self;
}

sub events {
    return {
        'registered' => {
            event => {
                title => 'new user created',
            },
        },
        'payment' => {
            event => {
                title => 'user payment',
                kind => 'UserService',
                method => 'activate_services',
            },
        },
        'receipt' => {
            event => {
                title => 'make receipt',
                kind => 'Cloud::Jobs',
                method => 'make_receipt',
            },
        },
        'bonus' => {
            event => {
                title => 'user payment with bonuses',
                kind => 'UserService',
                method => 'activate_services',
            },
        },
        'credit' => {
            event => {
                title => 'user payment by credit',
                kind => 'UserService',
                method => 'activate_services',
            },
        },
    };
}

sub render_mail_text {
    my $self = shift;
    my %args = (
        text => '',
        vars => {},
        @_,
    );

    my $text = defined $args{text} ? $args{text} : '';
    my %vars = %{ $args{vars} || {} };

    $text =~ s/\{\{\s*([a-zA-Z_]\w*)\s*\}\}/defined $vars{$1} ? $vars{$1} : ''/ge;

    return $text;
}

sub set_email {
    my $self = shift;
    my %args = (
        email => undef,
        @_,
    );

    my $email  = lc( $args{email} );
    unless ( is_email( $email ) ) {
        return { msg => 'is not email' };
    }

    my $login = $self->logins->id( $email, ['email'] );
    if ( $login ) {
        return { msg => 'already in use' };
    }

    # Passwords are per account: without its own hash the new address falls
    # back to users.password, which may be older than the password of the
    # account the user is signed in with. Carry that password over.
    # Legacy hashes are salted with the login and cannot be moved.
    my $current = $self->{login};
    my $hash = $current && $current->get_type =~ /^(?:login|email)$/ ? $current->get_password : undef;
    undef $hash unless $hash && $hash =~ /^\$\d+\$/;

    $self->logins->add(
        login => $email,
        type => 'email',
        settings => {
            email => {
                verified => 0,
            },
            $hash ? ( password => { hash => $hash } ) : (),
        },
    );

    return { msg => 'Successful' };
}

sub get_emails {
    my $self = shift;

    my @emails;
    my $emails_logins = $self->logins->items( where => { type => 'email' } );
    for ( @$emails_logins ) {
        push @emails, {
            email          => $_->get_login,
            email_verified => $_->settings->{email}->{verified} // 0,
            is_primary => int ( $_->get_login eq $self->get_login ),
        };
    }
    @emails = sort { $b->{is_primary} <=> $a->{is_primary} } @emails;
    return @emails;
}

sub get_email {
    my $self = shift;

    my @emails = $self->get_emails;
    return scalar @emails ? @emails[0] : {};
}

sub delete_email {
    my $self = shift;
    my %args = (
        email => undef,
        @_,
    );

    my $email = lc( $args{email} // '' );
    return { msg => 'Email not found' } unless $email;

    # Scope the lookup to the current user, otherwise any authenticated
    # user could delete another user's email login by guessing its address.
    my $login = $self->logins->id( $email, ['email'], user_id => $self->id );
    unless ( $login ) {
        return { msg => 'Email not found' };
    }

    # The address the user signs in with (users.login): deleting its account
    # would lock the user out.
    if ( lc( $self->get_login // '' ) eq $email ) {
        report->status( 400 );
        report->add_error('Primary email cannot be deleted');
        return undef;
    }

    $login->delete();

    return { msg => 'Successful' };
}

sub is_blocked { shift->get_block };

sub validate_attributes {
    my $self = shift;
    my $method = shift;
    my %args = @_;

    my $report = get_service('report');
    return 1 if $method eq 'set';
    return 1 if $self->authenticated->is_admin;

    unless ( $args{login} ) {
        $report->add_error('Login is empty');
    }
    unless ( $args{login}=~/^[\w\d@._-]+$/ ) {
        $report->add_error('Login is short or incorrect');
    }

    unless ( $args{password} ) {
        $report->add_error('Password is empty');
    }
    if ( length $args{password} < 6 ) {
        $report->add_error('Password is short');
    }

    return $report->is_success;
}

sub check_exists_logins {
    my $self = shift;
    my %args = (
        login => undef,
        types => ['login','email','phone'],
        @_,
    );

    return undef unless $args{login};

    if ( my $login = $self->logins->id( $args{login}, $args{types} ) ) {
        return scalar $login->get;
    }

    return undef;
}

sub services {
    my $self = shift;
    return get_service('UserService', user_id => $self->id );
}

sub us {
    my $self = shift;
    my $usi = shift;
    return $self->srv('us', $usi ? ( _id => $usi ) : () );
}

sub storage {
    my $self = shift;
    return $self->srv('storage');
}

sub spool {
    my $self = shift;
    return $self->srv('spool');
}

sub spool_history {
    my $self = shift;
    return $self->srv('SpoolHistory');
}

sub mail {
    my $self = shift;
    return $self->srv('Transport::Mail');
}

sub set {
    my $self = shift;
    my %args = (
        get_smart_args( @_ ),
    );

    if ( $args{block} ) {
        get_service('sessions')->delete_user_sessions( user_id => $self->user_id );
    }

    if (( defined $args{credit} && $args{credit} > 0 && $self->get_credit != $args{credit} )
        || $args{perm_credit}
    ){
        $self->make_event( 'credit', settings => { credit => $args{credit} } );
    }

    if ( exists $args{phone} ) {
        $self->_set_legacy_phone( delete $args{phone} );
    }

    return %args ? $self->SUPER::set( %args ) : 1;
}

sub _set_legacy_phone {
    my $self = shift;
    my $phone = shift;

    return 1 unless defined $phone && length $phone;

    ( my $digits = $phone ) =~ s/\D+//g;
    return 1 unless length $digits;

    my $logins = $self->logins;
    return 1 if $logins->id( $digits, ['phone'], user_id => $self->id );

    return $logins->add( login => $phone, type => 'phone' );
}

sub set_balance {
    my $self = shift;
    my %args = (
        balance => 0,
        bonus => 0,
        @_,
    );

    my @keys = sort keys %args;
    my @values = @args{@keys};

    my $data = join(',', map { "$_=$_+?" } @keys);
    my $ret = $self->do("UPDATE users SET $data WHERE user_id=?", @values, $self->id);

    $self->reload() if $ret;

    return $ret;
}

sub set_bonus {
    my $self = shift;
    my %args = (
        bonus => 0,
        comment => undef,
        get_smart_args( @_ ),
    );

    return undef if !$args{bonus} || $args{bonus} == 0;

    # Billing locks the owner before updating shared bonus statistics.
    # A concurrent credit must wait for the owner in the same order.
    $self->reload( extra => 'FOR UPDATE' ) or return undef;
    my $bonus_id = $self->bonus->add( %args );

    unless ( $bonus_id && $self->set_balance( bonus => $args{bonus} ) ) {
        $self->rollback;
        $self->report->add_error('Unable to record bonus');
        return undef;
    }
    $self->make_event( 'bonus', settings => { bonus_id => $bonus_id } ) if $args{bonus} > 0;

    return $bonus_id;
}

sub set_credit {
    my $self = shift;
    my $credit = shift;

    $self->make_event( 'credit', settings => { credit => $credit } ) if defined $credit && $credit > 0;
    return $self->set( credit => $credit );
}

# method for api
sub add_bonus {
    my $self = shift;
    my $bonus = shift;
    my $comment = shift;

    if ( $comment && !ref $comment ) {
        $comment = { msg => $comment };
    }

    return $self->set_bonus(
        bonus => $bonus,
        comment => $comment,
    );
}

sub payment {
    my $self = shift;
    my %args = (
        money => 0,
        currency => undef,
        uniq_key => undef,
        get_smart_args( @_ ),
    );

    if ( $args{user_id} ) {
        switch_user( $args{user_id} );
        $self = $self->id( $args{user_id} );
    }

    my $pays = $self->pays;

    if ( defined $args{uniq_key} && $args{uniq_key} ne '' ) {
        my ( $exists ) = $pays->_list(
            where => {
                user_id => $self->id,
                uniq_key => $args{uniq_key},
            },
            limit => 1,
        );
        return scalar $pays->id( $exists->{id} )->get if $exists;
    }

    my $pay_id;
    unless ( $pay_id = $pays->add( %args ) ) {
        get_service('report')->add_error("Can't make a payment");
        $self->logger->error( %args );
        return undef;
    }

    unless ( defined $self->set_balance( balance => $args{money} ) ) {
        $self->rollback;
        $self->report->add_error('Unable to update balance');
        return undef;
    }
    $self->add_bonuses_for_partners( $args{money} ) if $args{money} && $args{money} > 0;

    $self->make_event( 'payment', settings => { pay_id => $pay_id } );

    my $srv_customlab_nalog = cfg('pay_systems')->{'srv_customlab_nalog'};
    if ( $srv_customlab_nalog && $srv_customlab_nalog->{enabled} ) {
        $self->make_event( 'receipt', settings => { pay_id => $pay_id } ) if $args{money} && $args{money} > 0;
    }

    return scalar $pays->id( $pay_id )->get;
}

sub recash {
    my $self = shift;

    my %before = $self->get;

    my $money_total = $self->pays->sum->{money} // 0;
    my $bonus_total = $self->bonus->sum->{bonus} // 0;

    my $wd_sum = $self->wd->sum // 0;
    my $wd_total = $wd_sum->{total};
    my $wd_bonus = $wd_sum->{bonus};

    my $balance = $money_total - $wd_total;
    my $bonus = $bonus_total - $wd_bonus;

    $self->set(
        balance => $balance,
        bonus => $bonus_total, # calc bonuses by the bonus table, because it also contains withdraws data
    );

    return {
        before => {
            balance => round( $before{balance} ),
            bonus => round( $before{bonus} ),
        },
        after => {
            balance => round( $self->balance ),
            bonus => round( $self->get_bonus ),
        },
        delta => {
            balance => round( $self->balance - $before{balance}),
            bonus => round( $self->get_bonus - $before{bonus}),
        }
    };
}

sub add_bonuses_for_partners {
    my $self = shift;
    my $payment = shift;

    if ( my $partner = $self->partner ) {
        my $percent = $partner->income_percent;
        my $bonus = $payment * $percent / 100;
        $partner->set_bonus( bonus => $bonus,
            comment => {
                from_user_id => $self->id,
                payment => $payment,
                percent => $percent,
            },
        ) if $bonus;
    }
}

sub delete {
    my $self = shift;
    my %args = (
        force => 0,
        get_smart_args( @_ ),
    );

    my $report = get_service('report');

    if ( $self->is_admin ) {
        $report->add_error("Can't delete admin");
        return undef;
    }

    unless ( $args{force} ) {
        if ( $self->get_balance ) {
            $report->add_error("Can't delete user with non-zero balance");
            return undef;
        }

        my @usi = $self->services->list_for_api();
        if ( scalar @usi ) {
            $report->add_error("Can't delete user with services");
            return undef;
        }
    }

    my @objects = qw(
        UserService
        withdraw
        bonus
        pay
        profile
        storage
        spool
        SpoolHistory
        sessions
        Acts
        ActsData
        promo
        User::Logins
    );

    get_service( $_, user_id => $self->id )->delete_all for @objects;

    return $self->SUPER::delete();
}

*pay = \&pays;

sub pays {
    my $self = shift;
    return $self->srv('pay');
}

sub has_payments {
    my $self = shift;
    return $self->pays->last ? 1 : 0;
}

sub has_withdraws {
    my $self = shift;
    return $self->wd->last ? 1 : 0;
}

sub has_services {
    my $self = shift;
    return $self->us->has_services;
}

sub bonus {
    my $self = shift;
    return get_service('bonus', user_id => $self->id );
}

*wd = \&withdraws;

sub withdraws {
    my $self = shift;
    return get_service('withdraw', user_id => $self->id );
}

sub promo {
    my $self = shift;
    return get_service('promo', user_id => $self->id );
}

sub is_admin {
    my $self = shift;

    my $group = $self->group;
    return $group && $group->get_is_admin ? 1 : 0;
}

# Группа пользователя (users.gid). undef, если gid не задан/равен 0, либо
# такой группы не существует (для обратной совместимости - как если бы
# группа не была задана вовсе).
sub group {
    my $self = shift;

    my $gid = $self->get_gid;
    return undef unless $gid;

    my $group = get_service('User::Groups', _id => $gid );
    return ( $group && $group->get ) ? $group : undef;
}

# Группа аккаунта (accounts.settings.gid), которым выполнен вход в
# текущем запросе (см. Core::User::auth и SHM.pm). Может ещё сильнее
# сузить права, выданные группой пользователя, но не расширить их.
sub account_group {
    my $self = shift;

    my $login = $self->{login} || return undef;
    my $gid = $login->get_settings->{gid};
    return undef unless $gid;

    my $group = get_service('User::Groups', _id => $gid );
    return ( $group && $group->get ) ? $group : undef;
}

# Итоговое решение по доступу к $uri методом $method.
# Если группа пользователя не задана/не найдена - это НЕ снимает проверку
# группы аккаунта: каждый уровень (пользователь, затем аккаунт) проверяется
# независимо, отсутствие ограничения на одном уровне не отменяет проверку
# другого (см. can_access ниже).
sub can_access {
    my $self = shift;
    my %args = (
        uri => undef,
        method => undef,
        @_,
    );

    if ( my $group = $self->group ) {
        return 0 unless $group->check( %args );
    }

    if ( my $account_group = $self->account_group ) {
        return 0 unless $account_group->check( %args );
    }

    return 1;
}

sub list_for_api {
    my $self = shift;
    my %args = (
        admin => 0,
        filter => {},
        where => {},
        @_,
    );

    if ( $args{filter}->{settings} ) {
        $args{where}->{settings} = { '-like' => delete $args{filter}->{settings} };
    }

    if ( $args{admin} ) {
        $args{where}->{user_id} = $args{user_id} if $args{user_id};
    } else {
        $args{where}->{user_id} = $self->id;
    }

    my @list = $self->SUPER::list_for_api( %args );
    # get_phone() below issues extra SELECTs on the same connection, which
    # would otherwise clobber FOUND_ROWS() before found_rows() is read.
    $self->{_found_rows_cache} = $self->SUPER::found_rows();

    for ( @list ) {
        $_->{phone} = $self->id( $_->{user_id} )->get_phone if $_->{user_id};
    }

    if ($args{cabinet_access} && !$args{admin}) {
        my %pages = (
            '/services' => '/user/service',
            '/balance' => '/user/pay/paysystems',
            '/operations' => '/user/pay',
            '/notifications' => '/user/notifications',
            '/tickets' => '/user/ticket',
            '/profile' => '/user/profile',
        );
        my %access = map {
            my $method = $_ eq '/profile' ? 'POST' : 'GET';
            $_ => ($self->can_access(uri => $pages{$_}, method => $method) ? 1 : 0)
        } keys %pages;
        for (@list) {
            $_->{cabinet_access} = \%access;
        }
    }

    return @list;
}

sub api_profile_update {
    my $self = shift;
    my %args = get_smart_args(@_);
    my %update;
    $update{full_name} = $args{full_name} if exists $args{full_name};
    $update{phone} = $args{phone} if exists $args{phone};
    return { error => 'Нет данных для изменения' } unless %update;
    $self->set(%update);
    return { ok => 1, data => { $self->list_for_api } };
}

sub api_notifications {
    my ($self) = @_;
    my $now = time;
    my $items = $self->settings->{cabinet_notifications};
    $items = [ grep { ref($_) eq 'HASH' && (($now - ($_->{created_at} || $now)) < 86400) } @{ref($items) eq 'ARRAY' ? $items : []} ];
    $self->set_settings({ cabinet_notifications => $items });
    my $enabled = $self->settings->{cabinet_broadcasts_enabled};
    eval { $self->dbh->do(q{CREATE TABLE IF NOT EXISTS cabinet_news (id VARCHAR(64) NOT NULL PRIMARY KEY,title VARCHAR(255) NOT NULL,body MEDIUMTEXT NOT NULL,media_id VARCHAR(255) DEFAULT NULL,media_type VARCHAR(32) DEFAULT NULL,created_at DATETIME NOT NULL,expires_at DATETIME NOT NULL,KEY cabinet_news_expires (expires_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4}); };
    eval { $self->dbh->do(q{CREATE TABLE IF NOT EXISTS cabinet_news_reactions (news_id VARCHAR(64) NOT NULL,user_id BIGINT NOT NULL,reaction ENUM('like','dislike') NOT NULL,created_at DATETIME NOT NULL,PRIMARY KEY (news_id,user_id),KEY cabinet_news_reactions_user (user_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4}); };
    my $news = eval {
        my $rows = $self->dbh->selectall_arrayref(
            'SELECT n.id,n.title,n.body,n.media_id,n.media_type,n.created_at,(SELECT r.reaction FROM cabinet_news_reactions r WHERE r.news_id=n.id AND r.user_id=? LIMIT 1) AS reaction,(SELECT COUNT(*) FROM cabinet_news_reactions r WHERE r.news_id=n.id AND r.reaction="like") AS likes,(SELECT COUNT(*) FROM cabinet_news_reactions r WHERE r.news_id=n.id AND r.reaction="dislike") AS dislikes FROM cabinet_news n WHERE n.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR) ORDER BY n.created_at DESC LIMIT 25', { Slice => {} }, $self->id,
        );
        [ map { +{ id=>$_->{id}, title=>$_->{title}, body=>$_->{body}, media_id=>$_->{media_id}, media_type=>$_->{media_type}, created=>$_->{created_at}, url=>'/news/'.$_->{id}, reaction=>$_->{reaction}, likes=>0+($_->{likes}||0), dislikes=>0+($_->{dislikes}||0), kind=>'broadcast' } } @$rows ];
    };
    if (!$news) {
        logger->error('Cabinet news query failed: ' . ($@ || $self->dbh->errstr || 'unknown database error'));
        $news = [];
    }
    my @legacy = grep { !($_->{kind} && $_->{kind} eq 'broadcast') } @{ref($items) eq 'ARRAY' ? $items : []};
    return { notifications => [ @$news, @legacy ], broadcasts_enabled => !defined($enabled) || $enabled ? 1 : 0 };
}

sub api_news_media {
    my $self = shift;
    my %args = get_smart_args(@_);
    my ($file_id) = $self->dbh->selectrow_array(q{
        SELECT media_id FROM cabinet_news
        WHERE id=? AND media_type='photo' AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
    }, undef, $args{id});
    return { error => 'Фото новости недоступно' } unless $file_id;

    require LWP::UserAgent;
    require MIME::Base64;
    my $config = get_service('config');
    my $broadcast = $config->data_by_name('broadcast') || {};
    my $telegram = $config->data_by_name('telegram') || {};
    my $profile = $broadcast->{telegram_profile};
    my @profiles = grep { ref($_) eq 'HASH' && $_->{token} } values %$telegram;
    my $token = $profile ? ($telegram->{$profile} || {})->{token}
        : ($telegram->{token} || (@profiles == 1 ? $profiles[0]{token} : undef));
    return { error => 'Профиль Telegram для фото не настроен' }
        unless $token && $token =~ /\A\d+:[A-Za-z0-9_-]+\z/;

    my $ua = LWP::UserAgent->new(timeout => 8, max_size => 5 * 1024 * 1024, max_redirect => 0);
    my $meta = $ua->post("https://api.telegram.org/bot$token/getFile", { file_id => $file_id });
    my $result = $meta->is_success ? eval { decode_json($meta->content) } : undef;
    my $path = $result && $result->{ok} ? $result->{result}{file_path} : '';
    return { error => 'Фото новости недоступно' }
        unless $path && $path =~ m{\Aphotos/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)\z}i;
    my $photo = $ua->get("https://api.telegram.org/file/bot$token/$path");
    my $mime = lc($photo->header('Content-Type') || '');
    return { error => 'Фото новости недоступно' }
        unless $photo->is_success && !$photo->header('Client-Aborted')
            && $mime =~ m{\Aimage/(?:jpeg|png|webp)\z};
    return { mime_type => $mime, content => MIME::Base64::encode_base64($photo->content, '') };
}

sub save_cabinet_news {
    my $self = shift;
    my %args = get_smart_args(@_);
    my $id = $args{id} || die 'News id is required';
    my $title = defined($args{title}) ? $args{title} : 'Новость vBios';
    my $body = defined($args{body}) ? $args{body} : '';
    my $db = $self->dbh;
    $db->do(q{CREATE TABLE IF NOT EXISTS cabinet_news (id VARCHAR(64) NOT NULL PRIMARY KEY,title VARCHAR(255) NOT NULL,body MEDIUMTEXT NOT NULL,media_id VARCHAR(255) DEFAULT NULL,media_type VARCHAR(32) DEFAULT NULL,created_at DATETIME NOT NULL,expires_at DATETIME NOT NULL,KEY cabinet_news_expires (expires_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4});
    $db->do('INSERT INTO cabinet_news (id,title,body,media_id,media_type,created_at,expires_at) VALUES (?,?,?,?,?,NOW(),DATE_ADD(NOW(), INTERVAL 24 HOUR)) ON DUPLICATE KEY UPDATE title=VALUES(title),body=VALUES(body),media_id=VALUES(media_id),media_type=VALUES(media_type),expires_at=VALUES(expires_at)', undef, $id, $title, $body, $args{media_id}, $args{media_type});
    return $id;
}

sub api_notifications_settings {
    my $self = shift;
    my %args = get_smart_args(@_);
    my $enabled = $args{enabled};
    die 'enabled must be boolean' unless defined($enabled) && "$enabled" =~ /^(?:0|1|true|false)$/i;
    $enabled = "$enabled" =~ /^(?:1|true)$/i ? 1 : 0;
    $self->set_settings({ cabinet_broadcasts_enabled => $enabled });
    return { broadcasts_enabled => $enabled };
}
sub api_news_reaction {
    my $self = shift;
    my %args = get_smart_args(@_);
    my $id = $args{id} || '';
    my $reaction = $args{reaction} || '';
    die 'Некорректная реакция' unless $reaction eq 'like' || $reaction eq 'dislike';
    my $db = $self->dbh;
    $db->do(q{
        CREATE TABLE IF NOT EXISTS cabinet_news_reactions (
            news_id VARCHAR(64) NOT NULL,
            user_id BIGINT NOT NULL,
            reaction ENUM('like','dislike') NOT NULL,
            created_at DATETIME NOT NULL,
            PRIMARY KEY (news_id,user_id),
            KEY cabinet_news_reactions_user (user_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    });
    my ($exists) = $db->selectrow_array('SELECT 1 FROM cabinet_news WHERE id=? LIMIT 1', undef, $id);
    die 'Новость не найдена' unless $exists;
    my $user_id = $self->user_id;
    die 'Пользователь не определён' unless defined($user_id) && $user_id =~ /^\d+$/;
    my $saved = $db->do('INSERT INTO cabinet_news_reactions (news_id,user_id,reaction,created_at) VALUES (?,?,?,NOW()) ON DUPLICATE KEY UPDATE reaction=VALUES(reaction),created_at=NOW()', undef, $id, $user_id, $reaction);
    die 'Не удалось сохранить реакцию в базе данных' unless defined $saved;
    my ($likes) = $db->selectrow_array('SELECT COUNT(*) FROM cabinet_news_reactions WHERE news_id=? AND reaction="like"', undef, $id);
    my ($dislikes) = $db->selectrow_array('SELECT COUNT(*) FROM cabinet_news_reactions WHERE news_id=? AND reaction="dislike"', undef, $id);
    return { id => $id, reaction => $reaction, likes => 0 + ($likes || 0), dislikes => 0 + ($dislikes || 0) };
}

sub _avatar_storage_config { my $self=shift; my $cfg=get_service('config')->data_by_name('ticket')||{}; my $s=$cfg->{storage}||{}; die 'Avatar object storage is not configured' unless ($s->{provider}||'') eq 'yandex' && $s->{bucket}; return $s; }
sub api_avatar_upload {
    my $self = shift;
    my %args = get_smart_args(@_);
    require Core::TicketStorage;
    my ($bytes, $mime, $ext) = Core::TicketStorage->decode_image($args{data});
    my $cfg = $self->_avatar_storage_config;
    my $storage = Core::TicketStorage->new($cfg);
    my $key = $storage->key($self->user_id, $ext, 'avatars');
    $storage->request('PUT', $cfg->{bucket}, $key, $bytes, $mime);
    my $saved = $self->dbh->do(
        'INSERT INTO user_avatars(user_id,bucket,object_key,mime_type,size) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE bucket=VALUES(bucket),object_key=VALUES(object_key),mime_type=VALUES(mime_type),size=VALUES(size),updated_at=CURRENT_TIMESTAMP',
        undef, $self->user_id, $cfg->{bucket}, $key, $mime, length($bytes),
    );
    die 'Profile photo metadata could not be saved' unless defined $saved;
    return {data => {data => $args{data}, mime_type => $mime, size => length($bytes)}};
}
sub api_avatar { my $self=shift; require Core::TicketStorage; require MIME::Base64; my $row=$self->dbh->selectrow_hashref('SELECT bucket,object_key,mime_type,size,updated_at FROM user_avatars WHERE user_id=?',undef,$self->user_id); return {data=>undef} unless $row; my $storage=Core::TicketStorage->new($self->_avatar_storage_config); my $url=$storage->download_url($row->{bucket},$row->{object_key}); my $bytes=eval { $storage->request('GET',$row->{bucket},$row->{object_key}) }; my $encoded=defined($bytes) ? MIME::Base64::encode_base64($bytes,'') : undef; return {data=>{url=>$url,mime_type=>$row->{mime_type},size=>0+$row->{size},updated_at=>$row->{updated_at},data=>$encoded}}; }
sub api_avatar_delete { my $self=shift; $self->dbh->do('DELETE FROM user_avatars WHERE user_id=?',undef,$self->user_id); return {ok=>1}; }

sub found_rows {
    my $self = shift;
    return exists $self->{_found_rows_cache}
        ? delete( $self->{_found_rows_cache} )
        : $self->SUPER::found_rows();
}

sub _list {
    my $self = shift;
    my %args = (
        where => {},
        get_smart_args( @_ ),
    );

    unless ( exists $args{where}{ sprintf("%s.%s", $self->table, $self->get_table_key ) } ||
             exists $args{where}{ $self->get_table_key }
    ) {
        $args{where}->{block} //= 0;
    }

    return $self->SUPER::_list( %args );
}

sub profile {
    my $self = shift;

    my $profile = get_service("profile");
    my ( $item ) = $profile->_list(
        where => {
            user_id => $self->id,
        },
        limit => 1,
    );

    return %{ $item->{data} || {} };
}

sub logins {
    my $self = shift;
    return $self->srv('User::Logins');
}

sub emails {
    my $self = shift;

    my $emails = $self->logins->filter(
        type => \('eq:email'),
        settings => { 'email.verified' => \'isTrue' },
    )->items;

    my $logins = pluck( $emails, 'get_login' ) || [];
    return wantarray ? @$logins : $logins;
}

sub email {
    my $self = shift;

    my ( $email ) = $self->emails;
    return $email;
}

sub phones {
    my $self = shift;

    my $phones = $self->logins->filter( type => \('eq:phone') )->items;

    my $logins = pluck( $phones, 'get_login' ) || [];
    return wantarray ? @$logins : $logins;
}

sub get_phone {
    my $self = shift;

    my ($contact) = $self->dbh->selectrow_array(
        "SELECT login FROM accounts WHERE user_id = ? AND type = 'phone_contact'", undef, $self->id,
    );
    return $contact if defined $contact;

    my @phones = $self->phones;
    return @phones ? join( ', ', @phones ) : undef;
}

*phone = \&get_phone;

sub save_contact_phone {
    my ($self, $phone) = @_;
    return { ok => 0, reason => 'invalid_phone' }
        unless defined $phone && $phone =~ /\A\s*\+?[0-9() .-]{10,24}\s*\z/;
    $phone =~ s/[^0-9]//g;
    $phone =~ s/\A8/7/ if length($phone) == 11;
    return { ok => 0, reason => 'invalid_phone' } unless $phone =~ /\A7[0-9]{10}\z/;

    my $uid = $self->id;
    return { ok => 0, reason => 'save_failed' } unless $uid;
    my $db = $self->dbh;
    local $db->{RaiseError} = 1;
    my $result = eval {
        my ($owner) = $db->selectrow_array(
            'SELECT user_id FROM users WHERE user_id = ? FOR UPDATE', undef, $uid,
        );
        die 'User missing' unless $owner;
        my ($other_owner) = $db->selectrow_array(
            "SELECT user_id FROM accounts WHERE login = ? AND type = 'phone' AND user_id <> ?",
            undef, $phone, $uid,
        );
        return { ok => 0, reason => 'phone_in_use' } if $other_owner;
        my ($previous) = $db->selectrow_array(
            "SELECT login FROM accounts WHERE user_id = ? AND type = 'phone_contact' FOR UPDATE", undef, $uid,
        );
        if (!defined $previous) {
            $db->do("INSERT INTO accounts (login, type, user_id) VALUES (?, 'phone_contact', ?)",
                undef, $phone, $uid) or die 'Contact insert failed';
        } elsif ($previous ne $phone) {
            $db->do("UPDATE accounts SET login = ? WHERE login = ? AND type = 'phone_contact' AND user_id = ?",
                undef, $phone, $previous, $uid) or die 'Contact update failed';
        }
        1;
    };
    return { ok => 1, phone => $phone } if $result;
    return { ok => 0, reason => $db->err && $db->err == 1062 ? 'phone_in_use' : 'save_failed' };
}

# Sends a phone verification code through an enabled HTTP server configured in
# SHM. The SMS gateway contract is intentionally small and documented in
# docs/telegram-bot-sms-phone-setup.md.
sub phone_verification_send {
    my $self = shift;
    my $phone = shift // '';
    my $server_name = shift || 'SMS хостинг';

    $phone =~ s/\D+//g;
    return { ok => 0, reason => 'invalid_phone' }
        unless $phone =~ /^7\d{10}$/;

    my $existing = $self->logins->id( $phone, ['phone'] );
    return { ok => 0, reason => 'phone_in_use' }
        if $existing && $existing->get_user_id != $self->id;
    return { ok => 0, reason => 'phone_already_verified' }
        if $existing && $existing->get_user_id == $self->id;

    my $cache = $self->cache;
    my $rate_key = 'vbios:phone:send:' . $self->id;
    my $send_count = $cache->increment( $rate_key, 60 );
    return { ok => 0, reason => 'rate_limited' }
        unless defined $send_count && $send_count == 1;
    my $hourly_key = 'vbios:phone:send-hour:' . $self->id;
    my $hourly_count = $cache->increment( $hourly_key, 3600 );
    return { ok => 0, reason => 'rate_limited' }
        unless defined $hourly_count && $hourly_count <= 5;
    my $phone_rate_key = 'vbios:phone:send-phone:' . sha256_hex($phone);
    my $phone_count = $cache->increment( $phone_rate_key, 3600 );
    return { ok => 0, reason => 'rate_limited' }
        unless defined $phone_count && $phone_count <= 3;

    my $server_service = $self->srv('server');
    my @servers = $server_service->list_by_transport('http');
    my ($sms_server) = grep {
        my $name = $_->{name} // '';
        lc($name) eq lc($server_name)
    } @servers;
    unless ($sms_server) {
        return { ok => 0, reason => 'server_not_found' };
    }

    my $host = $sms_server->{host} // '';
    unless ($host =~ m{^https?://[^\s]+$}i) {
        return { ok => 0, reason => 'invalid_server_host' };
    }

    # Generate all six digits from the CSPRNG rather than rand().
    my $code = join '', map { int(random_string(1, [0 .. 9])) } 1 .. 6;
    my $text = "Код подтверждения vBios: $code. Никому не сообщайте его.";
    my $pending_key = 'vbios:phone:pending:' . $self->id;
    my $saved = $cache->set_json(
        $pending_key,
        { phone => $phone, code => $code },
        600,
    );
    unless ($saved) {
        return { ok => 0, reason => 'temporary_failure' };
    }

    my $settings = $sms_server->{settings} || {};
    my $response = eval {
        $self->srv('Transport::Http')->post(
            $host,
            content => {
                action => 'send_verification_code',
                phone => $phone,
                code => $code,
                text => $text,
                message => $text,
                user_id => $self->id,
            },
            (ref $settings->{headers} eq 'HASH' ? (headers => $settings->{headers}) : ()),
            timeout => 8,
            full_response => 1,
            sensitive => 1,
        );
    };
    unless (ref $response eq 'HASH'
        && ($response->{http_code} || 0) >= 200
        && ($response->{http_code} || 0) < 300) {
        $cache->delete($pending_key);
        return { ok => 0, reason => 'sms_delivery_failed' };
    }

    my $body = $response->{body};
    if (ref $body eq 'HASH'
        && (exists $body->{ok} && !$body->{ok}
            || exists $body->{success} && !$body->{success})) {
        $cache->delete($pending_key);
        return { ok => 0, reason => 'sms_delivery_failed' };
    }
    return { ok => 1 };
}

sub phone_verification_check {
    my $self = shift;
    my $code = shift // '';
    $code =~ s/\s+//g;
    return { ok => 0, reason => 'invalid_code' } unless $code =~ /^\d{6}$/;

    my $cache = $self->cache;
    my $key = 'vbios:phone:pending:' . $self->id;
    my $pending = $cache->get_json($key);
    return { ok => 0, reason => 'expired' }
        unless ref $pending eq 'HASH' && $pending->{phone} && $pending->{code};

    my $attempts = $cache->increment($key . ':attempts', 600);
    unless (defined $attempts && $attempts <= 5) {
        $cache->delete($key);
        $cache->delete($key . ':attempts');
        return { ok => 0, reason => 'too_many_attempts' };
    }
    unless ($code eq $pending->{code}) {
        return { ok => 0, reason => 'invalid_code' };
    }

    my $existing = $self->logins->id($pending->{phone}, ['phone']);
    if ($existing && $existing->get_user_id != $self->id) {
        $cache->delete($key);
        $cache->delete($key . ':attempts');
        return { ok => 0, reason => 'phone_in_use' };
    }
    unless ($existing) {
        my $created = $self->logins->add(
            login => $pending->{phone},
            type => 'phone',
        );
        unless ($created) {
            return { ok => 0, reason => 'save_failed' };
        }
    }

    $cache->delete($key);
    $cache->delete($key . ':attempts');
    return { ok => 1, phone => $pending->{phone} };
}

sub phone_verification_cancel {
    my $self = shift;
    my $cache = $self->cache;
    $cache->delete('vbios:phone:pending:' . $self->id);
    $cache->delete('vbios:phone:pending:' . $self->id . ':attempts');
    return 1;
}

sub referrals {
    my $self = shift;

    return $self->items(
        where => {
            partner_id => $self->id,
        },
    );
}

sub referrals_count {
    my $self = shift;

    my $ret = $self->count(
        fields => [''],
        where => {
            partner_id => $self->id,
        },
    );

    return $ret->{rows_count};
}

sub api_referrals {
    my $self = shift;
    return { total => $self->referrals_count };
}

sub switch {
    my $self = shift;
    my $user_id = shift;

    if ( my $user = $self->id( $user_id ) ) {
        switch_user( $user->id );
        return $user;
    }
    return undef;
}

sub delete_autopayment {
    my $self = shift;
    my %args = (
        pay_system => undef,
        @_,
    );

    my $pay_system = $args{pay_system};

    my $settings = $self->get_settings;

    if ($pay_system) {
        delete $settings->{pay_systems}->{$pay_system};
    } else {
        delete $settings->{pay_systems};
    }

    $self->set( settings => $settings );
    return {
        success => 1,
    }
}

sub income_percent {
    my $self = shift;

    my $percent = 0;

    my $p_settings = $self->get_settings->{partner};
    if ( exists $p_settings->{income_percent} ) {
        return $p_settings->{income_percent} || 0;
    }

    return cfg('billing')->{partner}->{income_percent} || 0;
}

sub list_autopayments {
    my $self = shift;

    my $ps = cfg('pay_systems') || return {};
    my %pay_systems = %{ $self->get_settings->{pay_systems} || {} };

    for ( keys %pay_systems ) {
        delete $pay_systems{ $_ } unless $ps->{ $_ }->{allow_recurring};
    }
    return \%pay_systems;
}

sub has_autopayment {
    my $self = shift;
    return keys %{ $self->list_autopayments };
}

sub make_autopayment {
    my $self = shift;
    my $amount = shift;

    unless ( $amount ) {
        $self->logger->info("Пропускаем автоплатеж: отсутствует сумма");
        return 0;
    }

    if ( $self->get_settings->{deny_auto_payments} ) {
        $self->logger->info("Пропускаем автоплатеж: самозапрета (легаси вариант)");
        return 0;
    }

    my $auto_payments = hash_merge(
        $self->get_settings->{auto_payments},
        cfg('billing')->{auto_payments},
    );

    unless ($auto_payments->{enabled}) {
        $self->logger->info("Пропускаем автоплатеж: отключены в конфиге");
        return 0;
    }

    if ( my $max_amount = $auto_payments->{withdraw}->{max_amount} ) {
        if ( $amount > $max_amount ) {
            $self->logger->info("Пропускаем автоплатеж: ограничение максимальной суммы");
            return 0;
        }
    }

    if ( my $period = $auto_payments->{withdraw}->{period} ) {
        if ( my $last_payment_date = $auto_payments->{last_payment}->{date} ) {
            my $next_payment_date = add_period( $last_payment_date, $period );
            # Если сейчас раньше чем следующий платеж, выходим
            if ( now() lt $next_payment_date ) {
                $self->logger->info("Пропускаем автоплатеж: следующий платеж разрешен после $next_payment_date");
                return 0;
            }
        }
    }

    my $session_id = $self->gen_session->{id};
    my $transport = get_service('Transport::Http');

    my %pay_systems = %{ $self->list_autopayments };
    unless (%pay_systems) {
        $self->logger->info("Пропускаем автоплатеж: нет доступных платежных систем");
        return undef;
    }

    for my $name ( keys %pay_systems ) {
        my $response = $transport->http(
            url => sprintf("%s/shm/pay_systems/%s.cgi",
                cfg('api')->{url},
                $name,
            ),
            method => 'post',
            headers => {
                session_id => $session_id,
            },
            content => {
                action => 'payment',
                amount => $amount,
                $pay_systems{ $name },
            },
        );

        if ( $response->is_success ) {
            $self->set_settings({
                auto_payments => {
                    last_payment => {
                        ps_name => $name,
                        date => now(),
                        amount => $amount,
                    },
                },
            });
            $self->logger->info("Автоплатеж успешно совершен");
            return 1;
        }
    }
    $self->logger->info("Автоплатеж не прошел");
    return 0;
}

sub active_count {
    my $self = shift;

    if ( my $cnt = $self->cache->get('shm_active_users_count') ) {
        return $cnt;
    }

    my ($cnt) = $self->dbh->selectrow_array("
        SELECT COUNT(DISTINCT us.user_id)
        FROM user_services AS us
        INNER JOIN withdraw_history AS wd ON us.withdraw_id = wd.withdraw_id
        WHERE
            us.status = 'ACTIVE' AND
            us.expire IS NOT NULL AND
            (wd.bonus > 0 OR wd.total > 0)
        "
    );

    $self->cache->set('shm_active_users_count', $cnt, 86400);

    return $cnt || 0;
}

sub telegram { shift->srv('Transport::Telegram') };

sub partner {
    my $self = shift;

    my $partner_id = $self->get_partner_id;
    return undef unless $partner_id;

    return $self->id( $partner_id );
}

sub api_search_for_admins {
    my $self = shift;
    my %args = (
        admin => 0,
        limit => 25,
        offset => 0,
        text => '',
        @_,
    );

    return $self->list_for_api() unless $args{admin};

    my $text = $args{text} // '';
    $text =~ s/^\s+//;
    $text =~ s/\s+$//;

    return $self->list_for_api(%args) unless length $text;

    # Keep the same list API guardrails for limit.
    $args{limit} = int( $args{limit} // 25 );
    $args{limit} = 25   if $args{limit} < 0;
    $args{limit} = 25   if $args{limit} == 0 && !$args{admin};
    $args{limit} = 1000 if !$args{admin} && $args{limit} > 1000;

    my $order = $self->query_for_order(%args);

    # Find user_ids that have a matching login in the logins table
    my @matched_logins = $self->logins->_list(
        where => { login => { '-like' => "%$text%" } },
    );
    my @logins_user_ids = map { $_->{user_id} } @matched_logins;

    my @or_where = (
        { full_name => { '-like' => "%$text%" } },
        { sprintf('CAST(%s AS CHAR)', 'settings') => { '-like' => "%$text%" } },
    );

    push @or_where, { user_id => { '-in' => \@logins_user_ids } } if @logins_user_ids;
    push @or_where, { user_id => int($text) } if $text =~ /^\d+$/;

    my %where = (
        -OR => \@or_where,
    );

    return $self->_list(
        limit => $args{limit},
        offset => $args{offset},
        calc => 1,
        where => \%where,
        $order ? ( order => $order ) : (),
    );
}

1;
