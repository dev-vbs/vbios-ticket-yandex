package Core::Remnawave;
use v5.14;
use utf8;
use Core::System::ServiceManager qw(get_service);
use Core::Utils qw(encode_json decode_json);
use Core::Const;
use Digest::SHA qw(sha256_hex hmac_sha256_hex);
use POSIX qw(strftime);

# Native SHM spool handler for paid cabinet expansions. This avoids relying on
# a manually imported LOCAL template while preserving the normal retry path.
sub task_fulfill_addon {
    my ($self,$task)=@_;
    my $order_id=eval { $task->settings->{user_service_id} };
    return (FAIL,{error=>'Addon order ID is missing from the task'})
        unless defined($order_id) && $order_id =~ /^[1-9][0-9]*$/;
    my $result=eval { $self->fulfill_addon(order_id=>$order_id) };
    if ($@ || ref($result) ne 'HASH' || !$result->{ok}) {
        my $error=$@ || 'Addon fulfillment returned no success confirmation';
        $error =~ s/[\r\n]+/ /g;
        return (FAIL,{error=>substr($error,0,300)});
    }
    # The entitlement is confirmed: remove the one-time add-on order by its ID.
    # A failure retries this task; the ledger prevents a second entitlement.
    unless (eval { $self->_remove_addon_order($order_id) }) {
        my $error=$@ || 'Addon applied, but the order is not removed yet';
        $error =~ s/[\r\n]+/ /g;
        return (FAIL,{error=>substr($error,0,300)});
    }
    return (SUCCESS,{result=>$result->{already_applied}
        ? 'Expansion was already confirmed; the add-on order is removed'
        : 'Remnawave confirmed the expansion; the add-on order is removed'});
}

sub _remove_addon_order {
    my ($self,$order_id)=@_;
    my $us=get_service('USObject',_id=>$order_id);
    return 1 unless $us && $us->get_status ne STATUS_REMOVED;
    # Only add-on orders may be removed here, never the main subscription.
    my $settings=$us->settings;
    return 0 unless ref($settings) eq 'HASH' && ref($settings->{remna_addon}) eq 'HASH';
    # PROGRESS means an activation command is still running: retry later.
    return 0 unless $us->get_status eq STATUS_ACTIVE && $us->lock;
    return $us->delete_force ? 1 : 0;
}

# Queue fulfillment from the SHM service lifecycle after billing confirms a
# CREATE/ACTIVATE event. This covers both immediate payment and a later retry
# after the user tops up their balance.
sub queue_addon_fulfillment {
    my ($self,%args)=@_;
    my $order_id=$args{order_id};
    return undef unless defined($order_id) && $order_id =~ /^[1-9][0-9]*$/;
    my $us=get_service('USObject',_id=>$order_id) or return undef;
    return undef unless $us->is_paid;
    my $settings=eval { $us->settings } || {};
    return undef unless ref($settings) eq 'HASH' && ref($settings->{remna_addon}) eq 'HASH';

    my $owner_id=$us->user_id;
    return undef unless defined($owner_id) && $owner_id =~ /^[1-9][0-9]*$/;
    my $ledger=eval { $self->dbh->selectrow_hashref(
        'SELECT applied FROM remnawave_addon_ledger WHERE order_id=? AND user_id=?',
        undef,$order_id,$owner_id) };
    return { already_applied=>1 } if $ledger && $ledger->{applied};

    my $task=$us->srv('spool')->create(
        user_id=>$owner_id,
        user_service_id=>$order_id,
        prio=>10,
        event=>{
            name=>'CREATE',
            title=>'Выдача расширения Remnawave',
            kind=>'Remnawave',
            method=>'task_fulfill_addon',
        },
        settings=>{category=>'remna_addon',user_service_id=>$order_id},
    );
    return undef unless $task;
    return { queued=>1, task_id=>$task->{id} };
}

sub _cabinet_user {
    my ($self,$id)=@_;
    my $key='remna-user-v1-'.sha256_hex(join(':',$self->_cfg->{url},$self->_cfg->{api_token},$self->user_id,$id));
    my $u=eval { $self->cache->get_json($key) };
    return $u if ref($u) eq 'HASH';
    $u=$self->_remna_response($self->_request(path=>"/api/users/$id"));
    die 'Invalid user response' unless ref($u) eq 'HASH';
    eval { $self->cache->set_json($key,$u,30) };
    return $u;
}
sub _cabinet_invalidate {
    my ($self,$row,$id)=@_;
    my $cfg=$self->_cfg;
    eval {
        $self->cache->delete('remna-user-v1-'.sha256_hex(join(':',$cfg->{url},$cfg->{api_token},$self->user_id,$id)));
        for my $section (qw(nodes traffic history diagnostics)) {
            $self->cache->delete('remna-cabinet-v2-'.sha256_hex(join(':',$cfg->{url},$cfg->{api_token},$self->user_id,$row->{user_service_id},$id,$section)));
        }
    };
}

# Server choices are an administrator-defined entitlement allowlist, never node IDs from clients.
sub _server_choices {
    my ($self,$row)=@_;
    my $defs=$self->_cfg->{server_choices} || [];
    die 'Invalid server choices' unless ref($defs) eq 'ARRAY';
    my @allowed;
    for my $d (@$defs) {
        next unless ref($d) eq 'HASH' && ($d->{key} || '') =~ /^[a-zA-Z0-9_-]{1,64}$/;
        next unless ref($d->{tariff_ids}) eq 'ARRAY' && grep { $_ == $row->{service_id} } @{$d->{tariff_ids}};
        next unless ref($d->{squad_uuids}) eq 'ARRAY' && @{$d->{squad_uuids}};
        die 'Invalid server squad' if grep { !defined($_) || ref($_) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i } @{$d->{squad_uuids}};
        push @allowed,$d;
    }
    return \@allowed;
}
sub api_select_server {
    my ($self,%a)=@_;
    my $result=eval {
        my $row=$self->_owned_or_error($a{user_service_id});
        die 'Active target required' unless ($row->{status} || '') eq 'ACTIVE';
        my $choices=$self->_server_choices($row);
        my ($choice)=grep { $_->{key} eq ($a{server} || '') } @$choices;
        die 'Server not allowed' unless $choice;
        my %managed=map { map { $_=>1 } @{$_->{squad_uuids}} } @$choices;
        # Paid location grants must not be part of the free switching pool.
        die 'Paid location overlaps server choices' if grep { ref($_) eq 'HASH' && ($_->{type} || '') eq 'locations' && $managed{$_->{squad_uuid} || ''} } @{$self->_cfg->{addons} || []};
        my $lock='remna-addon-'.substr(sha256_hex(join(':',$self->_cfg->{url},$row->{user_service_id})),0,48);
        my ($locked)=$self->dbh->selectrow_array('SELECT GET_LOCK(?, 5)',undef,$lock);
        die 'Server selection busy' unless $locked;
        my $value=eval {
            if (@{$self->_cfg->{addons} || []}) {
                my ($pending)=$self->dbh->selectrow_array('SELECT order_id FROM remnawave_addon_ledger WHERE user_id=? AND target_id=? AND applied=0 AND order_id<>? LIMIT 1',undef,$self->user_id,$row->{user_service_id},0);
                die 'An addon is pending; retry after fulfillment' if $pending;
            }
            my $id=$self->_remna_id($row);
            my $u=$self->_request(path=>"/api/users/$id")->{response};
            die 'Invalid user' unless ref($u) eq 'HASH';
            my %squads=map { (ref($_) ? $_->{uuid} : $_)=>1 } @{$u->{activeInternalSquads} || []};
            delete @squads{keys %managed};
            $squads{$_}=1 for @{$choice->{squad_uuids}};
            # A lost PATCH response must not leave the old selection cached.
            $self->_cabinet_invalidate($row,$id);
            my $updated=$self->_request(path=>'/api/users',method=>'patch',content=>{id=>$id,activeInternalSquads=>[sort keys %squads]})->{response};
            die 'Selection not confirmed' unless ref($updated) eq 'HASH';
            my %got=map { (ref($_) ? $_->{uuid} : $_)=>1 } @{$updated->{activeInternalSquads} || []};
            die 'Selection not confirmed' if keys(%got)!=keys(%squads) || grep { !$got{$_} } keys %squads;
            $self->_cabinet_invalidate($row,$id);
            {ok=>1};
        };
        my $error=$@;
        $self->dbh->selectrow_array('SELECT RELEASE_LOCK(?)',undef,$lock);
        die $error if $error;
        $value;
    };
    return $result if $result;
    get_service('report')->status(400);
    get_service('report')->add_error('Не удалось подтвердить выбор сервера. Обновите список перед повтором. Администратору: проверьте server_choices и права API.');
    return undef;
}

# Only these dedicated methods are routed to customers. No arbitrary API paths.
sub _cabinet_read {
    my ($self,$row,$section)=@_;
    my $id=$self->_remna_id($row);
    my $key='remna-cabinet-v2-'.sha256_hex(join(':',$self->_cfg->{url},$self->_cfg->{api_token},$self->user_id,$row->{user_service_id},$id,$section));
    my $cached=eval { $self->cache->get_json($key) };
    return $cached if ref($cached) eq 'HASH';
    my $result;
    if ($section eq 'nodes') {
        my $allowed=$self->_request(path=>"/api/users/$id/accessible-nodes")->{response};
        die 'Invalid accessible nodes' unless ref($allowed->{activeNodes}) eq 'ARRAY';
        my $health_key='remna-health-v1-'.sha256_hex($self->_cfg->{url}.$self->_cfg->{api_token});
        my $health=eval { $self->cache->get_json($health_key) };
        unless (ref($health) eq 'HASH') {
            my $nodes=eval { $self->_request(path=>'/api/nodes')->{response} };
            $health={};
            if (ref($nodes) eq 'ARRAY') {
                for (@$nodes) { $health->{$_->{uuid}}=$_->{isDisabled} ? 'maintenance' : $_->{isConnected} ? 'online' : 'offline'; }
                eval { $self->cache->set_json($health_key,$health,20) };
            }
        }
        my $choices=$self->_server_choices($row);
        my $u=@$choices ? $self->_cabinet_user($id) : {};
        my %current=map { (ref($_) ? $_->{uuid} : $_)=>1 } @{$u->{activeInternalSquads} || []};
        my %managed=map { map { $_=>1 } @{$_->{squad_uuids}} } @$choices;
        my @selected=grep { $current{$_} } keys %managed;
        $result={server_options=>[map { my $d=$_; my %wanted=map { $_=>1 } @{$d->{squad_uuids}}; {key=>$d->{key},title=>$d->{title} || $d->{key},selected=>(@selected==keys(%wanted) && !grep { !$wanted{$_} } @selected) ? 1 : 0} } @$choices],nodes=>[map { {name=>$_->{nodeName},country=>$_->{countryCode},status=>$health->{$_->{uuid}} || 'unknown'} } @{$allowed->{activeNodes}}]};
    } elsif ($section eq 'traffic') {
        my $end=strftime('%Y-%m-%d',gmtime(time));
        my $start=strftime('%Y-%m-%d',gmtime(time-29*86400));
        my $r=$self->_request(path=>"/api/bandwidth-stats/users/$id?start=$start&end=$end")->{response};
        die 'Invalid bandwidth statistics' unless ref($r->{categories}) eq 'ARRAY' && ref($r->{sparklineData}) eq 'ARRAY';
        $result={days=>$r->{categories},bytes=>$r->{sparklineData},start=>$start,end=>$end};
    } elsif ($section eq 'history') {
        my $r=$self->_request(path=>"/api/users/$id/subscription-request-history")->{response};
        die 'Invalid subscription history' unless ref($r->{records}) eq 'ARRAY';
        $result={records=>[map { {at=>$_->{requestAt},client=>$_->{userAgent},type=>$_->{srrResponseType}} } @{$r->{records}}]};
    } else {
        my $u=$self->_cabinet_user($id);
        die 'Invalid user response' unless ref($u) eq 'HASH';
        my $t=$u->{userTraffic} || {};
        my @notices;
        push @notices,{kind=>'traffic',text=>'Использовано больше 80% трафика'} if $u->{trafficLimitBytes} && ($t->{usedTrafficBytes} || 0)>=$u->{trafficLimitBytes}*.8;
        my $expiry=$u->{expireAt} || '';
        my $soon=strftime('%Y-%m-%dT%H:%M:%S',gmtime(time+3*86400));
        push @notices,{kind=>'expiry',text=>'Срок услуги заканчивается в ближайшие три дня'} if $expiry && $expiry le $soon;
        my $device_error;
        eval {
            my $devices=$self->_request(path=>"/api/hwid/devices/$id");
            for (1..5) {
                last if ref($devices) eq 'ARRAY';
                last unless ref($devices) eq 'HASH';
                last if exists $devices->{devices};
                my $next=$devices->{response} // $devices->{data};
                last unless ref($next);
                $devices=$next;
            }
            $devices=$devices->{devices} if ref($devices) eq 'HASH';
            die 'Invalid devices' unless ref($devices) eq 'ARRAY';
            my $device_key='remna-device-notices-v1-'.sha256_hex($key);
            my $previous=$self->cache->get_json($device_key);
            my %current=map { sha256_hex($_->{hwid})=>1 } grep { ref($_) eq 'HASH' && $_->{hwid} } @$devices;
            my $new=ref($previous) eq 'HASH' && ref($previous->{seen}) eq 'HASH' && grep { !$previous->{seen}{$_} } keys %current;
            my $new_at=$new ? time : ref($previous) eq 'HASH' ? $previous->{new_at} : undef;
            $self->cache->set_json($device_key,{seen=>\%current,new_at=>$new_at},30*86400);
            push @notices,{kind=>'device',text=>'В подписке появилось новое устройство. Проверьте центр устройств.'} if $new_at && time-$new_at<3*86400;
            1;
        } or $device_error=1;
        $result={status=>$u->{status},billing_status=>$row->{status},billing_expires_at=>$row->{expire},expires_at=>$expiry,used_bytes=>$t->{usedTrafficBytes},limit_bytes=>$u->{trafficLimitBytes},reset_strategy=>$u->{trafficLimitStrategy},last_reset_at=>$u->{lastTrafficResetAt},notices=>\@notices,devices_unavailable=>$device_error ? 1 : 0};
    }
    eval { $self->cache->set_json($key,$result,30) };
    return $result;
}
sub api_cabinet {
    my ($self,%a)=@_;
    my $result=eval {
        my $row=$self->_owned_or_error($a{user_service_id});
        my $section=$a{section} || 'diagnostics';
        die 'Invalid section' unless $section =~ /^(nodes|traffic|history|diagnostics)$/;
        $self->_cabinet_read($row,$section);
    };
    return $result if $result;
    get_service('report')->status(502);
    get_service('report')->add_error('Не удалось обновить данные сервиса. Повторите позже.');
    return undef;
}
sub _cabinet_store_subscription {
    my ($self,$row,$u)=@_;
    die 'Missing replacement URL' unless ref($u) eq 'HASH' && ($u->{subscriptionUrl} || '') =~ m{^https?://};
    my $name=($self->_cfg->{storage_prefix} || 'vpn_mrzb_').$row->{user_service_id};
    my $storage=$self->srv('storage');
    $storage->save($name,{subscription_url=>$u->{subscriptionUrl},subscriptionUrl=>$u->{subscriptionUrl},shortUuid=>$u->{shortUuid}});
    my $entry=$storage->id($name) or die 'Storage entry missing';
    $entry->reload;
    my $check=$entry->data;
    die 'Storage save not confirmed' unless ref($check) eq 'HASH' && ($check->{subscription_url} || '') eq $u->{subscriptionUrl};
}
sub api_rotate_subscription {
    my ($self,%a)=@_;
    my $result=eval {
        my $row=$self->_owned_or_error($a{user_service_id});
        my $key='remna-revoke-'.$self->user_id.'-'.$row->{user_service_id};
        my $count=$self->cache->increment($key,86400);
        die 'Rate limit' unless defined($count) && $count<=3;
        my $id=$self->_remna_id($row);
        $self->_cabinet_invalidate($row,$id);
        my $u=$self->_request(path=>'/api/users/'.$id.'/actions/revoke',method=>'post',content=>{revokeOnlyPasswords=>\0})->{response};
        $self->_cabinet_store_subscription($row,$u);
        $self->_cabinet_invalidate($row,$id);
        {ok=>1,url=>$u->{subscriptionUrl}};
    };
    return $result if $result;
    get_service('report')->status(400);
    get_service('report')->add_error('Не удалось заменить ссылку. Проверьте текущую ссылку перед повторной попыткой. Лимит — три запроса в сутки.');
    return undef;
}
sub api_subscription_access {
    my ($self,%a)=@_;
    my $result=eval {
        my $row=$self->_owned_or_error($a{user_service_id});
        my $u=$self->_request(path=>'/api/users/'.$self->_remna_id($row))->{response};
        $self->_cabinet_store_subscription($row,$u);
        {ok=>1,url=>$u->{subscriptionUrl}};
    };
    return $result if $result;
    get_service('report')->status(502);
    get_service('report')->add_error('Не удалось получить текущую ссылку. Повторите позже.');
    return undef;
}
sub _addon_signature {
    my ($self,$uid,$target,$service,$definition)=@_;
    my $cfg=get_service('config')->data_by_name('remna') || {};
    die 'Addon signing key required (32+ characters)' unless length($cfg->{addon_signing_key} || '')>=32 && $cfg->{addon_signing_key} !~ /REPLACE|YOUR_|CHANGE_/i;
    my $message=join('|',$uid,$target,$service,$definition);
    my $key=$cfg->{addon_signing_key};
    # Digest::SHA accepts octets, not Perl's internal Unicode strings. Add-on
    # definitions can contain localized titles; normalize both inputs to UTF-8
    # bytes so signing and verification work identically after a DB JSON roundtrip.
    utf8::encode($message) if utf8::is_utf8($message);
    utf8::encode($key) if utf8::is_utf8($key);
    return hmac_sha256_hex($message,$key);
}
sub _remna_response {
    my ($self,$body)=@_;
    for (1..5) {
        last unless ref($body) eq 'HASH';
        my $next=$body->{response} // $body->{data};
        last unless ref($next);
        $body=$next;
    }
    return $body;
}
# Resolve a finite base entitlement for upgrades. Remnawave remains the source
# of truth when it already has a positive limit; tariff values are a fallback
# for profiles that have not yet received their initial template sync.
sub _base_entitlement_limit {
    my ($self,$row,$user,$type)=@_;
    my $field=$type eq 'devices' ? 'hwidDeviceLimit' : 'trafficLimitBytes';
    if (ref($user) eq 'HASH' && defined($user->{$field})
        && !ref($user->{$field}) && $user->{$field} =~ /^\d+$/
        && $user->{$field} > 0 && $user->{$field} <= 9007199254740991) {
        return 0+$user->{$field};
    }

    my @sources;
    for my $raw ($row->{settings},$row->{config},$self->{remna_service_server_settings},$self->_cfg) {
        my $source=ref($raw) eq 'HASH' ? $raw : eval { decode_json($raw || '{}') };
        push @sources,$source if ref($source) eq 'HASH';
    }
    for my $source (@sources) {
        my @values=$type eq 'devices'
            ? @{$source}{qw(hwidDeviceLimit hwid_device_limit)}
            : @{$source}{qw(trafficLimitBytes traffic_limit_bytes)};
        for my $value (@values) {
            next unless defined($value) && !ref($value) && $value =~ /^\d+$/
                && $value > 0 && $value <= 9007199254740991;
            return 0+$value;
        }
        if ($type eq 'traffic' && defined($source->{data_limit})
            && !ref($source->{data_limit}) && $source->{data_limit} =~ /^(?:\d+(?:\.\d*)?|\.\d+)$/
            && $source->{data_limit} > 0 && $source->{data_limit} <= 9007199254740991/1073741824) {
            my $bytes=int($source->{data_limit}*1073741824);
            return $bytes if $bytes > 0 && $bytes <= 9007199254740991;
        }
    }
    return undef;
}
sub _addon_units {
    my ($self,$def,$quantity)=@_;
    my $variable=exists $def->{amount_per_unit};
    my $unit=$variable ? $def->{amount_per_unit} : $def->{amount};
    $unit=1 if ($def->{type} // '') eq 'devices';
    my $min=$variable ? ($def->{min_quantity} // 1) : 1;
    my $max=$variable ? ($def->{max_quantity} // 10) : 1;
    die 'Invalid quantity configuration' unless defined($unit) && !ref($unit) && $unit =~ /^[1-9][0-9]{0,15}$/
        && !ref($min) && $min =~ /^[1-9][0-9]{0,3}$/
        && !ref($max) && $max =~ /^[1-9][0-9]{0,3}$/ && $min <= $max && $max <= 1000;
    $quantity=$min unless defined $quantity;
    die 'Invalid quantity' unless !ref($quantity) && $quantity =~ /^[1-9][0-9]{0,3}$/ && $quantity >= $min && $quantity <= $max;
    die 'Addon limit too large' if $unit > 9007199254740991 / $max;
    return {quantity=>0+$quantity,min_quantity=>0+$min,max_quantity=>0+$max,amount_per_unit=>0+$unit,amount=>$unit*$quantity};
}

# Validate the absolute entitlement saved in the independent ledger before
# replaying a stale/removed SHM addon order.  The ledger is deliberately
# independent from user_services, so a deleted addon order must not be used as
# a source of input again.  Only the immutable, already calculated entitlement
# can be replayed and it must be bounded to the fields accepted by Remnawave.
sub _validate_pending_addon_desired {
    my ($self,$desired)=@_;
    die 'Invalid pending addon desired value' unless ref($desired) eq 'HASH';
    my %allowed=map { $_=>1 } qw(id hwidDeviceLimit trafficLimitBytes activeInternalSquads);
    die 'Invalid pending addon desired fields'
        if grep { !$allowed{$_} } keys %$desired;
    die 'Invalid pending addon Remnawave id'
        unless defined($desired->{id}) && !ref($desired->{id})
            && "$desired->{id}" =~ /^[1-9][0-9]*$/;

    my @entitlement=grep { exists $desired->{$_} }
        qw(hwidDeviceLimit trafficLimitBytes activeInternalSquads);
    die 'Invalid pending addon entitlement' unless @entitlement == 1;
    if (exists $desired->{hwidDeviceLimit}) {
        die 'Invalid pending HWID limit'
            unless !ref($desired->{hwidDeviceLimit})
                && "$desired->{hwidDeviceLimit}" =~ /^[1-9][0-9]{0,15}$/
                && $desired->{hwidDeviceLimit} <= 9007199254740991;
    } elsif (exists $desired->{trafficLimitBytes}) {
        die 'Invalid pending traffic limit'
            unless !ref($desired->{trafficLimitBytes})
                && "$desired->{trafficLimitBytes}" =~ /^[1-9][0-9]{0,15}$/
                && $desired->{trafficLimitBytes} <= 9007199254740991;
    } else {
        die 'Invalid pending internal squads'
            unless ref($desired->{activeInternalSquads}) eq 'ARRAY'
                && @{$desired->{activeInternalSquads}};
        for my $squad (@{$desired->{activeInternalSquads}}) {
            die 'Invalid pending internal squad UUID'
                unless defined($squad) && !ref($squad)
                    && "$squad" =~ /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
        }
    }
    return 1;
}

# Replay an already persisted addon intent.  This path is used only while
# unblocking a newer paid addon.  It intentionally does not require the old
# addon user_services row to exist: administrators may remove that row after
# payment, while the autocommit ledger remains the durable receipt.  The
# target service and current user are still checked before any upstream write.
# Ledger rows are inserted only after payment and HMAC validation.  The legacy
# ledger schema does not retain the signed definition/service ID, so recovery
# validates its receipt shape and replays only the bounded absolute `desired`.
sub _recover_pending_addon {
    my ($self,%a)=@_;
    my $order_id=$a{order_id};
    die 'Pending addon order ID is required'
        unless defined($order_id) && "$order_id" =~ /^[1-9][0-9]*$/;
    my $ledger=$self->dbh->selectrow_hashref(
        'SELECT * FROM remnawave_addon_ledger WHERE order_id=? AND user_id=?',
        undef,$order_id,$self->user_id);
    die "Pending addon ledger $order_id not found for current user"
        unless ref($ledger) eq 'HASH';
    my $uid=$self->user_id;
    die "Pending addon ledger $order_id belongs to another user"
        unless defined($ledger->{user_id}) && "$ledger->{user_id}" eq "$uid";
    die "Pending addon ledger $order_id has no valid signed receipt"
        unless defined($ledger->{signature}) && $ledger->{signature} =~ /^[0-9a-f]{64}$/i;
    return {ok=>1,already_applied=>1} if $ledger->{applied};

    my $target_id=$a{target_id} // $ledger->{target_id};
    die 'Pending addon target is missing'
        unless defined($target_id) && "$target_id" =~ /^[1-9][0-9]*$/
            && defined($ledger->{target_id}) && "$ledger->{target_id}" eq "$target_id";
    my $target=$self->_owned_or_error($target_id);
    die 'Active target required' unless ($target->{status} || '') eq 'ACTIVE';

    my $lock='remna-addon-'.substr(sha256_hex(join(':',$self->_cfg->{url},$target_id)),0,48);
    my ($locked)=$self->dbh->selectrow_array('SELECT GET_LOCK(?, 5)',undef,$lock);
    die 'Addon busy; retry task' unless $locked;
    my $result=eval {
        $ledger=$self->dbh->selectrow_hashref(
            'SELECT * FROM remnawave_addon_ledger WHERE order_id=? AND user_id=?',undef,$order_id,$uid);
        die 'Pending addon ledger changed' unless $ledger && $ledger->{target_id} == $target_id;
        if ($ledger->{applied}) { {ok=>1,already_applied=>1}; }
        else {
            my $desired=eval { decode_json($ledger->{desired} || '') };
            die 'Invalid pending addon desired JSON' if $@;
            $self->_validate_pending_addon_desired($desired);
            my $id=$self->_remna_id($target);
            die 'Pending addon Remnawave binding changed'
                unless "$desired->{id}" eq "$id";

            my $updated=$self->_remna_response($self->_request(path=>"/api/users/$id"));
            die 'Invalid user response' unless ref($updated) eq 'HASH';
            my %patch=(id=>0+$id);
            my %effective=%$desired;
            $patch{hwidDeviceLimit}=0+$desired->{hwidDeviceLimit}
                if exists $desired->{hwidDeviceLimit}
                    && (!defined($updated->{hwidDeviceLimit}) || $updated->{hwidDeviceLimit} != $desired->{hwidDeviceLimit});
            $patch{trafficLimitBytes}=0+$desired->{trafficLimitBytes}
                if exists $desired->{trafficLimitBytes}
                    && (!defined($updated->{trafficLimitBytes}) || $updated->{trafficLimitBytes} != $desired->{trafficLimitBytes});
            # A replayed older order must never roll back a newer entitlement.  If a
            # larger finite value is already upstream, retain it and only close the
            # older receipt; the newer ledger remains the source of the larger value.
            for my $field (qw(hwidDeviceLimit trafficLimitBytes)) {
                next unless exists $desired->{$field};
                if (defined($updated->{$field}) && !ref($updated->{$field})
                    && "$updated->{$field}" =~ /^\d+$/
                    && ($updated->{$field} == 0 || $updated->{$field} > $desired->{$field})) {
                    $effective{$field}=0+$updated->{$field};
                    delete $patch{$field};
                }
            }
            if (exists $desired->{activeInternalSquads}) {
                my %squads=map { (ref($_) ? $_->{uuid} : $_)=>1 } @{$updated->{activeInternalSquads} || []};
                $squads{$_}=1 for @{$desired->{activeInternalSquads}};
                $effective{activeInternalSquads}=[sort keys %squads];
                my %current=map { (ref($_) ? $_->{uuid} : $_)=>1 } @{$updated->{activeInternalSquads} || []};
                $patch{activeInternalSquads}=$effective{activeInternalSquads}
                    if grep { !$current{$_} } @{$desired->{activeInternalSquads}};
            }
            if (keys %patch > 1) {
                $self->_request(path=>'/api/users',method=>'patch',content=>{%patch});
                $updated=$self->_remna_response($self->_request(path=>"/api/users/$id"));
                die 'Update not confirmed' unless ref($updated) eq 'HASH';
            }
            for my $field (qw(hwidDeviceLimit trafficLimitBytes)) {
                die 'Limit not confirmed'
                    if exists($desired->{$field})
                        && (!defined($updated->{$field})
                            || ($updated->{$field} != 0 && $updated->{$field} < $desired->{$field}));
                $effective{$field}=0+$updated->{$field}
                    if exists($effective{$field}) && defined($updated->{$field})
                        && ($updated->{$field} == 0 || $updated->{$field} > $effective{$field});
            }
            if ($desired->{activeInternalSquads}) {
                my %got=map { (ref($_) ? $_->{uuid} : $_)=>1 } @{$updated->{activeInternalSquads} || []};
                die 'Locations not confirmed' if grep { !$got{$_} } @{$desired->{activeInternalSquads}};
            }
            my $target_object=get_service('USObject',_id=>$target->{user_service_id});
            die 'Target service unavailable' unless $target_object;
            my $target_settings=decode_json($target->{settings} || '{}') || {};
            $target_settings->{hwidDeviceLimit}=$effective{hwidDeviceLimit}
                if exists $effective{hwidDeviceLimit};
            $target_settings->{trafficLimitBytes}=$effective{trafficLimitBytes}
                if exists $effective{trafficLimitBytes};
            $target_settings->{activeInternalSquads}=$effective{activeInternalSquads}
                if exists $desired->{activeInternalSquads};
            die 'Unable to save service settings'
                unless defined $target_object->set_settings($target_settings);
            my $saved=$self->dbh->do(
                'UPDATE remnawave_addon_ledger SET applied=1,applied_at=CURRENT_TIMESTAMP WHERE order_id=? AND user_id=?',
                undef,$order_id,$self->user_id);
            die 'Unable to confirm addon ledger' unless $saved;
            $self->_cabinet_invalidate($target,$id);
            {ok=>1,recovered=>1};
        }
    };
    my $error=$@;
    $self->dbh->selectrow_array('SELECT RELEASE_LOCK(?)',undef,$lock);
    die $error if $error;
    return $result;
}
sub api_addons {
    my ($self,%a)=@_;
    my $result=eval {
        my $row=$self->_owned_or_error($a{user_service_id});
        my $defs=$self->_cfg->{addons} || [];
        die 'Invalid addon configuration' unless ref($defs) eq 'ARRAY';
        my @list;
        my %unavailable;
        my @setup_issues;
        if (@$defs) {
            eval { $self->_addon_signature($self->user_id,$row->{user_service_id},0,'check'); 1 }
                or push @setup_issues,'Не настроен ключ подписи расширений. Администратору: задайте addon_signing_key.';
            eval { my ($ready)=$self->dbh->selectrow_array('SELECT COUNT(*) FROM remnawave_addon_ledger WHERE order_id=0'); die 'Schema missing' unless defined $ready; 1 }
                or push @setup_issues,'Не установлен журнал выдачи. Администратору: импортируйте remnawave-addons.sql в базу SHM.';
        }
        my $u=@$defs ? $self->_cabinet_user($self->_remna_id($row)) : {};
        for my $def (@$defs) {
            next unless ref($def) eq 'HASH';
            my $key=$def->{key} || 'unknown';
            unless (($def->{service_id} || '') =~ /^[1-9][0-9]*$/) {
                $unavailable{$key}='Не задан корректный ID услуги расширения.'; next;
            }
            if (ref($def->{tariff_ids}) ne 'ARRAY' || !@{$def->{tariff_ids}}) {
                $unavailable{$key}='В tariff_ids не указаны ID основных тарифов.'; next;
            }
            unless (grep { /^[1-9][0-9]*$/ && $_ == $row->{service_id} } @{$def->{tariff_ids}}) {
                $unavailable{$key}='Это расширение не включено для текущего тарифа.'; next;
            }
            # Paid locations are intentionally not offered in the customer
            # cabinet. Keep fulfillment support for already-created orders.
            next if ($def->{type} || '') eq 'locations';
            # A main tariff must never be mistaken for a separately priced addon.
            if ($def->{service_id} == $row->{service_id}) {
                $unavailable{$key}='ID услуги расширения совпадает с основным тарифом.'; next;
            }
            my $service=get_service('service',_id=>$def->{service_id});
            unless ($service) { $unavailable{$key}='Услуга SHM с указанным ID не найдена.'; next; }
            my $service_data=$service->get || {};
            unless (($service_data->{category} || '') eq 'remna_addon') {
                $unavailable{$key}='Для услуги SHM задайте категорию remna_addon.'; next;
            }
            unless (($def->{type} || '') =~ /^(devices|traffic)$/) {
                $unavailable{$key}='Поддерживаются типы устройств и трафика.'; next;
            }
            my $units=eval { $self->_addon_units($def) };
            unless ($units) { $unavailable{$key}='Проверьте amount_per_unit, min_quantity и max_quantity в настройках.'; next; }
            if ($service->get_period || $service->get_cost<=0 || !$service->price_list_check_allow_to_order) {
                $unavailable{$key}='Услуга должна быть разовой, платной и разрешённой к заказу.'; next;
            }
            if (@setup_issues) { $unavailable{$key}='Не завершена системная настройка расширений.'; next; }
            my $current_limit=$self->_base_entitlement_limit($row,$u,$def->{type});
            if (!$current_limit) {
                if ($def->{type} eq 'devices') {
                    $unavailable{$key}='Не удалось определить конечный лимит устройств. Задайте hwidDeviceLimit в настройках тарифа или профиля Remnawave.'; next;
                }
                $unavailable{$key}='Не удалось определить конечный лимит трафика. Задайте data_limit (ГиБ) или trafficLimitBytes в настройках тарифа.'; next;
            }
            push @list,{%$units,key=>$def->{key},title=>$def->{title},type=>$def->{type},unit_label=>$def->{unit_label},service_id=>$def->{service_id},cost=>$service->get_cost,current_limit=>$current_limit};
        }
        {addons=>\@list,setup_issues=>\@setup_issues,unavailable=>\%unavailable};
    };
    return $result if $result;
    return $self->_api_error('Дополнительные возможности сейчас недоступны');
}
sub api_purchase_addon {
    my ($self,%a)=@_;
    my $result=eval {
        my $row=$self->_owned_or_error($a{user_service_id});
        die 'Active target required' unless ($row->{status} || '') eq 'ACTIVE';
        my ($def)=grep { ref($_) eq 'HASH' && ($_->{key} || '') eq ($a{addon} || '') } @{$self->_cfg->{addons} || []};
        die 'Unknown addon' unless $def;
        die 'Tariff not allowed' if ref($def->{tariff_ids}) eq 'ARRAY' && !grep { $_ == $row->{service_id} } @{$def->{tariff_ids}};
        die 'Addon service cannot be the active tariff' if ($def->{service_id} || 0) == $row->{service_id};
        my $service=get_service('service',_id=>$def->{service_id});
        my $service_data=$service ? ($service->get || {}) : {};
        die 'Addon must be a paid one-time service' unless $service && !$service->get_period && $service->get_cost>0 && $service->price_list_check_allow_to_order;
        die 'Addon must use remna_addon category' unless ($service_data->{category} || '') eq 'remna_addon';
        # Location purchases are no longer exposed/supported from the cabinet.
        die 'Invalid addon type' unless ($def->{type} || '') =~ /^(devices|traffic)$/;
        my $units=$self->_addon_units($def,$a{quantity});
        my $u=$self->_remna_response($self->_request(path=>'/api/users/'.$self->_remna_id($row)));
        die 'Invalid user' unless ref($u) eq 'HASH';
        my $current_limit=$self->_base_entitlement_limit($row,$u,$def->{type});
        die 'Already unlimited' unless $current_limit;
        die 'Addon limit too large' if $current_limit+$units->{amount}>9007199254740991;
        my $count=$self->cache->increment('remna-addon-orders-'.$self->user_id,600);
        die 'Too many orders' unless defined($count) && $count<=5;
        my ($schema_ready)=$self->dbh->selectrow_array('SELECT COUNT(*) FROM remnawave_addon_ledger WHERE order_id=0');
        die 'Install addon ledger schema first' unless defined $schema_ready;
        my $definition=encode_json({%$def,%$units});
        my $signature=$self->_addon_signature($self->user_id,$row->{user_service_id},$def->{service_id},$definition);
        my $us=get_service('USObject')->create(service_id=>$def->{service_id},qnt=>$units->{quantity},auto_bill=>1,check_allow_to_order=>1,
            settings=>{remna_addon=>{target=>$row->{user_service_id},definition=>$definition,signature=>$signature}});
        die 'Order failed' unless $us;
        my $paid=$us->is_paid ? 1 : 0;
        my $total=$us->withdraw ? 0+($us->withdraw->get_total || 0) : 0;
        my $account=$us->user;
        my $balance=0+($account->get_balance || 0);
        my $credit=0+($account->get_credit || 0);
        my $available_bonus=Core::Billing::calc_available_bonuses($us->service,$account->get_bonus || 0,$total);
        my $topup=$total-$balance-$credit-$available_bonus;
        $topup=0 if $topup<0 || $paid;
        {ok=>1,order_id=>$us->id,paid=>$paid,total=>$total,balance=>$balance,topup_amount=>$topup};
    };
    return $result if $result;
    my $error=$@ || '';
    my $message=$error =~ /signing key/ ? 'Администратору: настройте addon_signing_key (openssl rand -hex 32).'
        : $error =~ /overlaps server choices/ ? 'Локация уже входит в бесплатный выбор серверов. Исправьте настройки расширения.'
        : $error =~ /ledger|schema/ ? 'Администратору: установите SQL-схему remnawave-addons.sql в базе SHM.'
        : $error =~ /Already unlimited/ ? 'Услуга уже безлимитная: это расширение не требуется.'
        : $error =~ /Already accessible/ ? 'Эта локация уже входит в подписку.'
        : $error =~ /Tariff not allowed/ ? 'Расширение недоступно для вашего тарифа: проверьте tariff_ids.'
        : $error =~ /one-time service/ ? 'Проверьте услугу SHM: период 0, цена больше нуля, заказ разрешён.'
        : $error =~ /Invalid quantity/ ? 'Укажите целое количество в разрешённом диапазоне. Обновите список расширений.'
        : $error =~ /Invalid squad/ ? 'Администратору: укажите настоящий UUID internal squad в расширении.'
        : 'Не удалось подтвердить заказ. Проверьте список услуг перед повторной покупкой.';
    get_service('report')->status(400);
    get_service('report')->add_error($message);
    return undef;
}
# Called by the paid SHM service's local activation event. Never routed to HTTP.
sub fulfill_addon {
    my ($self,%a)=@_;
    my $pending_depth=delete($a{_pending_depth}) || 0;
    die 'Too many chained addon recoveries; inspect the pending ledger' if $pending_depth > 12;
    my $order=eval { $self->_owned_or_error($a{order_id}) };
    unless ($order) {
        my $lookup_error=$@ || 'Unable to load addon order';
        die $lookup_error unless $lookup_error =~ /Service not found or not owned/;
        my $recovered=eval { $self->_recover_pending_addon(order_id=>$a{order_id}) };
        die "Unable to recover addon order $a{order_id}: $@" if $@;
        return $recovered;
    }
    my $us=get_service('USObject',_id=>$order->{user_service_id});
    die 'Payment required' unless $us && $us->is_paid;
    my $settings=decode_json($order->{settings} || '{}') || {};
    my $meta=$settings->{remna_addon} || die 'Not an addon order';
    die 'Invalid addon signature' unless ($meta->{signature} || '') eq $self->_addon_signature($self->user_id,$meta->{target},$order->{service_id},$meta->{definition});
    my $target=$self->_owned_or_error($meta->{target});
    die 'Active target required' unless ($target->{status} || '') eq 'ACTIVE';
    my $lock='remna-addon-'.substr(sha256_hex(join(':',$self->_cfg->{url},$meta->{target})),0,48);
    my ($locked)=$self->dbh->selectrow_array('SELECT GET_LOCK(?, 5)',undef,$lock);
    die 'Addon busy; retry task' unless $locked;
    my $result=eval {
        # SHM holds a row lock on the order during local tasks. Never write that
        # row from the autocommit connection: the separate ledger survives task
        # rollback without blocking on SHM's own lock.
        my $ledger=$self->dbh->selectrow_hashref('SELECT * FROM remnawave_addon_ledger WHERE order_id=? AND user_id=?',undef,$order->{user_service_id},$self->user_id);
        die 'Ledger binding changed' if $ledger && ($ledger->{target_id}!=$meta->{target} || ($ledger->{signature} || '') ne $meta->{signature});
        if ($ledger && $ledger->{applied}) { {ok=>1,already_applied=>1}; }
        else {
            my ($pending)=$self->dbh->selectrow_array('SELECT order_id FROM remnawave_addon_ledger WHERE user_id=? AND target_id=? AND applied=0 AND order_id<>? LIMIT 1',undef,$self->user_id,$meta->{target},$order->{user_service_id});
            if ($pending) { {recover_pending_order=>0+$pending,target_id=>0+$meta->{target}}; }
            elsif ($ledger) { {recover_current_order=>1}; }
            else {
                my $def=decode_json($meta->{definition});
                my $id=$self->_remna_id($target);
                my $desired;
                {
                    my $u=$self->_remna_response($self->_request(path=>"/api/users/$id"));
                    die 'Invalid user' unless ref($u) eq 'HASH';
                    $desired={id=>$id};
                    if (($def->{type} || '') eq 'devices' || ($def->{type} || '') eq 'traffic') {
                        die 'Invalid quantity' unless ($def->{amount} || '') =~ /^[1-9][0-9]{0,15}$/;
                        my $field=$def->{type} eq 'devices' ? 'hwidDeviceLimit' : 'trafficLimitBytes';
                        my $current_limit=$self->_base_entitlement_limit($target,$u,$def->{type});
                        die 'Already unlimited' unless $current_limit;
                        $desired->{$field}=$current_limit+$def->{amount};
                        die 'Addon limit too large' if $desired->{$field}>9007199254740991;
                    } elsif (($def->{type} || '') eq 'locations') {
                        die 'Invalid squad UUID' unless ($def->{squad_uuid} || '') =~ /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
                        my %squads=map { (ref($_) ? $_->{uuid} : $_)=>1 } @{$u->{activeInternalSquads} || []};
                        $squads{$def->{squad_uuid}}=1;
                        $desired->{activeInternalSquads}=[sort keys %squads];
                    } else { die 'Unknown addon type'; }
                    my $saved=$self->dbh->do('INSERT INTO remnawave_addon_ledger (order_id,user_id,target_id,signature,desired,applied) VALUES (?,?,?,?,?,0)',undef,$order->{user_service_id},$self->user_id,$meta->{target},$meta->{signature},encode_json($desired));
                    die 'Unable to persist addon ledger' unless $saved;
                }
                die 'Binding changed' unless ref($desired) eq 'HASH' && $desired->{id} == $id;
                # Remnawave UsersController.updateUser accepts this exact
                # PATCH body (UpdateUserBodyDto): numeric id plus the
                # entitlement field. Do not send SHM-only metadata upstream.
                my %patch=(id=>0+$desired->{id});
                $patch{hwidDeviceLimit}=0+$desired->{hwidDeviceLimit}
                    if exists $desired->{hwidDeviceLimit};
                $patch{trafficLimitBytes}=0+$desired->{trafficLimitBytes}
                    if exists $desired->{trafficLimitBytes};
                $patch{activeInternalSquads}=$desired->{activeInternalSquads}
                    if exists $desired->{activeInternalSquads};
                $self->_request(path=>'/api/users',method=>'patch',content=>{ %patch });
                # Confirm the persisted entitlement with the same
                # GET /api/users/{id} operation described by the OpenAPI
                # contract. A successful PATCH response alone is not proof
                # that the limit is visible/enforced yet.
                my $updated=$self->_remna_response($self->_request(path=>"/api/users/$id"));
                die 'Update not confirmed' unless ref($updated) eq 'HASH';
                for my $field (qw(hwidDeviceLimit trafficLimitBytes)) {
                    die 'Limit not confirmed' if exists($desired->{$field}) && ($updated->{$field} // -1)!=$desired->{$field};
                }
                if ($desired->{activeInternalSquads}) {
                    my %got=map { (ref($_) ? $_->{uuid} : $_)=>1 } @{$updated->{activeInternalSquads} || []};
                    die 'Locations not confirmed' if grep { !$got{$_} } @{$desired->{activeInternalSquads}};
                }
                # Keep the confirmed upstream values in the SHM service settings.
                # The cabinet can render the effective limit immediately, while
                # Remnawave remains the authoritative source for enforcement.
                my $target_object = get_service('USObject', _id => $target->{user_service_id});
                die 'Target service unavailable' unless $target_object;
                my $target_settings = decode_json($target->{settings} || '{}') || {};
                $target_settings->{hwidDeviceLimit} = $desired->{hwidDeviceLimit}
                    if exists $desired->{hwidDeviceLimit};
                $target_settings->{trafficLimitBytes} = $desired->{trafficLimitBytes}
                    if exists $desired->{trafficLimitBytes};
                $target_settings->{activeInternalSquads} = $desired->{activeInternalSquads}
                    if exists $desired->{activeInternalSquads};
                die 'Unable to save service settings'
                    unless defined $target_object->set_settings($target_settings);
                my $saved=$self->dbh->do('UPDATE remnawave_addon_ledger SET applied=1,applied_at=CURRENT_TIMESTAMP WHERE order_id=? AND user_id=?',undef,$order->{user_service_id},$self->user_id);
                die 'Unable to confirm addon ledger' unless $saved;
                $self->_cabinet_invalidate($target,$id);
                {ok=>1};
            }
        }
    };
    my $error=$@;
    $self->dbh->selectrow_array('SELECT RELEASE_LOCK(?)',undef,$lock);
    die $error if $error;
    if (ref($result) eq 'HASH' && $result->{recover_current_order}) {
        return $self->_recover_pending_addon(order_id=>$order->{user_service_id},target_id=>$meta->{target});
    }
    if (ref($result) eq 'HASH' && $result->{recover_pending_order}) {
        my $pending=$result->{recover_pending_order};
        my $recovered=eval {
            $self->_recover_pending_addon(
                order_id=>$pending,
                target_id=>$result->{target_id},
            )
        };
        die "Unable to recover earlier addon order $pending: $@" if $@;
        die "Earlier addon order $pending returned no success confirmation"
            unless ref($recovered) eq 'HASH' && ($recovered->{ok} || $recovered->{already_applied});
        return $self->fulfill_addon(order_id=>$order->{user_service_id},_pending_depth=>$pending_depth+1);
    }
    return $result;
}
1;
