use strict;
use warnings;
use Test::More;
use JSON::PP;
use lib 'server/app/lib';
our (%services,$paid,%rows,@requests,$fail_patch,$fail_settings_save,$lock_available,$configured_addons,$server_choices,%ledger,$last_patch,$addon_task_queued,$queued_task);
BEGIN {
    package Core::System::ServiceManager;
    use Exporter 'import';
    our @EXPORT_OK=qw(get_service);
    sub get_service {
        return $main::services{USObject}
            if $_[0] eq 'USObject' && defined $_[2] && $_[1] eq '_id' && $_[2] == 88;
        return bless({ row => $main::rows{$_[2]} }, 'FakeTargetUS')
            if $_[0] eq 'USObject' && defined $_[2] && $_[1] eq '_id' && $_[2] == 10;
        return $main::services{$_[0]};
    }
    $INC{'Core/System/ServiceManager.pm'}=1;
    package Core::Utils;
    use Exporter 'import';
    our @EXPORT_OK=qw(encode_json decode_json);
    sub encode_json { JSON::PP::encode_json($_[0]) }
    sub decode_json { JSON::PP::decode_json($_[0]) }
    $INC{'Core/Utils.pm'}=1;
}
use Core::Remnawave::Cabinet;
{
    package FakeReport;
    sub status { $_[0]{status}=$_[1] }
    sub add_error { push @{$_[0]{errors}},$_[1] }
    package FakeConfig;
    sub data_by_name { {addon_signing_key=>'a' x 40,addons=>$main::configured_addons || []} }
    package FakeOrder;
    sub is_paid { $main::paid }
    sub get_status { $main::order_status || 'ACTIVE' }
    sub lock { 1 }
    sub delete_force { $main::order_removed++; return 1 }
    sub id { 88 }
    sub user_id { 7 }
    sub srv { return $main::services{$_[1]} }
    sub settings { {remna_addon=>{target=>10,definition=>'{}',signature=>'test'}} }
    sub create { my ($self,%args)=@_; $self->{created}=\%args; $self }
    sub withdraw { bless {},'FakeWithdraw' }
    sub user { bless {},'FakeBillingUser' }
    sub service { bless {},'FakeAddonService' }
    package FakeWithdraw;
    sub get_total { 105 }
    package FakeBillingUser;
    sub get_balance { 20 }
    sub get_bonus { 0 }
    sub get_credit { 0 }
    package Core::Billing;
    sub calc_available_bonuses { $_[1] }
    package FakeAddonService;
    package FakeTask;
    sub settings { $_[0]{settings} }
    package FakeSpool;
    sub create { my ($self,%args)=@_; $main::queued_task=\%args; $main::addon_task_queued=1; return {id=>9001} }
    package FakeTargetUS;
    sub set_settings {
        my ($self, $settings) = @_;
        die 'settings save failed' if $main::fail_settings_save;
        return undef unless ref($settings) eq 'HASH';
        $self->{row}{settings} = JSON::PP::encode_json($settings);
        return 1;
    }
    package FakeStorage;
    sub save { $_[0]{$_[1]}=$_[2] }
    sub read { $_[0]{$_[2]} }
    sub id { $_[0]{active}=$_[1]; $_[0] }
    sub reload { $_[0] }
    sub data { $_[0]{$_[0]{active}} }
    package FakeCache;
    sub get_json { $_[0]{$_[1]} }
    sub set_json { $_[0]{$_[1]}=$_[2] }
    sub delete { delete $_[0]{$_[1]} }
    sub increment { ++$_[0]{$_[1]} }
    package FakeDB;
    sub selectrow_array {
        die 'missing table' if $_[0]{missing};
        my ($self,$sql,$attr,@a)=@_;
        if ($sql =~ /GET_LOCK/) { die 'MySQL lock name too long' if length($a[0])>64; return $main::lock_available; }
        if ($sql =~ /SELECT order_id FROM remnawave_addon_ledger/) {
            my ($uid,$target,$order)=@a;
            my ($pending)=grep { $_->{user_id}==$uid && $_->{target_id}==$target && $_->{order_id}!=$order && !$_->{applied} } values %main::ledger;
            return $pending ? $pending->{order_id} : undef;
        }
        return 1;
    }
    sub selectrow_hashref { $main::ledger{$_[3]} }
    sub do {
        my ($self,$sql,$attr,@a)=@_;
        if ($sql =~ /^INSERT INTO remnawave_addon_ledger/) {
            my ($id,$uid,$target,$signature,$desired)=@a;
            die 'Wrong owner' unless $uid==7;
            $main::ledger{$id}={order_id=>$id,user_id=>$uid,target_id=>$target,signature=>$signature,desired=>$desired,applied=>0};
        } elsif ($sql =~ /^UPDATE remnawave_addon_ledger/) { $main::ledger{$a[0]}{applied}=1; }
        else { die 'Unexpected database write'; }
        return 1;
    }
    package CabinetClient;
    our @ISA=('Core::Remnawave');
    sub user_id { 7 }
    sub _cfg { {url=>'https://panel.example',api_token=>'secret',storage_prefix=>'vpn_mrzb_',server_choices=>$main::server_choices || [],addons=>$main::configured_addons || []} }
    sub cache { $_[0]{cache} }
    sub dbh { $_[0]{db} ||= bless {},'FakeDB' }
    sub srv { $_[0]{storage} ||= bless {},'FakeStorage' }
    sub _owned { $main::rows{$_[2]} }
    sub _owned_or_error {
        my $row=$main::rows{$_[1]};
        die 'Service not found or not owned' unless $row && ($row->{status} || '') ne 'REMOVED';
        return $row;
    }
    sub _remna_id { 123 }
    sub _api_error { undef }
    sub _request {
        my ($self,%a)=@_;push @main::requests,\%a;
        my $p=$a{path};
        die 'transport failed' if $self->{fail_all};
        if ($p =~ /actions\/revoke$/) {
            $self->{user}={id=>123,subscriptionUrl=>'https://access.example/new',shortUuid=>'new-short'};
            return {response=>$self->{user}};
        }
        return {response=>{userId=>123,activeNodes=>[{uuid=>'allowed',nodeName=>'Berlin',countryCode=>'DE',activeSquads=>['private']}]}} if $p =~ /accessible-nodes/;
        return {response=>[{uuid=>'allowed',isConnected=>1,address=>'private-ip',port=>1234},{uuid=>'forbidden',isConnected=>1}]} if $p eq '/api/nodes';
        return {response=>{categories=>['2026-11-17'],sparklineData=>[1048576],topNodes=>[{uuid=>'private'}]}} if $p =~ /bandwidth-stats/;
        return {response=>{records=>[{userId=>123,requestAt=>'2026-11-18T12:00:00Z',userAgent=>'Example',requestIp=>'private-ip',srrRuleName=>'private-rule'}]}} if $p =~ /subscription-request-history/;
        return {response=>{devices=>$self->{devices} || [{hwid=>'phone'}]}} if $p =~ /hwid/;
        if ($p eq '/api/users' && $a{method} eq 'patch') {
            $main::last_patch=$a{content};
            die 'patch failed' if $main::fail_patch;
            $self->{user}={%{$self->{user} || {}},%{$a{content}}};
            return {response=>$self->{user}};
        }
        return {response=>$self->{user} || {id=>123,status=>'ACTIVE',hwidDeviceLimit=>3,trafficLimitBytes=>1000,userTraffic=>{usedTrafficBytes=>850},subscriptionUrl=>'private-url'}} if $p eq '/api/users/123';
        die "Unexpected request $p";
    }
}
$services{report}=bless {},'FakeReport';
$services{config}=bless {},'FakeConfig';
$services{USObject}=bless {},'FakeOrder';
$services{spool}=bless {},'FakeSpool';
my $client=bless {cache=>bless({},'FakeCache')},'CabinetClient';
$rows{10}={user_service_id=>10,user_id=>7,service_id=>2,status=>'ACTIVE',settings=>'{}'};
my $tariff_limits={user_service_id=>10,settings=>'{}',config=>JSON::PP::encode_json({hwidDeviceLimit=>4,data_limit=>'100'})};
is($client->_base_entitlement_limit($tariff_limits,{hwidDeviceLimit=>0},'devices'),4,'finite device limit falls back to the SHM tariff config');
is($client->_base_entitlement_limit($tariff_limits,{trafficLimitBytes=>0},'traffic'),100*1073741824,'GiB tariff traffic converts to Remnawave bytes');
is($client->_base_entitlement_limit($tariff_limits,{hwidDeviceLimit=>6},'devices'),6,'positive Remnawave device limit remains authoritative over tariff defaults');
my $r=$client->api_cabinet(user_service_id=>10,section=>'nodes');
is_deeply($r,{server_options=>[],nodes=>[{name=>'Berlin',country=>'DE',status=>'online'}]},'only allowed nodes and public status fields');
my $count=@requests;
$client->api_cabinet(user_service_id=>10,section=>'nodes');
is(scalar @requests,$count,'nodes cached');
$r=$client->api_cabinet(user_service_id=>10,section=>'traffic');
is_deeply($r->{bytes},[1048576],'daily bandwidth values');
ok(!exists $r->{topNodes},'traffic topology omitted');
$r=$client->api_cabinet(user_service_id=>10,section=>'history');
is_deeply($r->{records},[{at=>'2026-11-18T12:00:00Z',client=>'Example',type=>undef}],'subscription history privacy allowlist');
$r=$client->api_cabinet(user_service_id=>10,section=>'diagnostics');
is($r->{notices}[0]{kind},'traffic','quota notice at 80 percent');
ok(!grep({$_->{kind} eq 'device'} @{$r->{notices}}),'first visit establishes device baseline');
ok(!exists($r->{subscriptionUrl}),'diagnostics exclude secret subscription');
$client->_cabinet_invalidate($rows{10},123);
$client->{devices}=[{hwid=>'phone'},{hwid=>'laptop'}];
$r=$client->api_cabinet(user_service_id=>10,section=>'diagnostics');
ok(grep({$_->{kind} eq 'device'} @{$r->{notices}}),'new device detected relative to baseline');
$count=@requests;
ok(!defined $client->api_cabinet(user_service_id=>999,section=>'nodes'),'foreign service rejected');
is(scalar @requests,$count,'foreign service never reaches upstream');
ok(!defined $client->api_cabinet(user_service_id=>10,section=>'admin'),'unknown section rejected');
is(scalar @requests,$count,'unknown section never reaches upstream');

# Paid fulfillment uses the real implementation with DB/transport fixtures.
my $definition=JSON::PP::encode_json({type=>'traffic',amount=>500});
my $signature=$client->_addon_signature(7,10,20,$definition);
my $wide_definition=JSON::PP->new->canonical->encode({title=>"\x{0414}\x{043E}\x{043F}\x{043E}\x{043B}\x{043D}\x{0438}\x{0442}\x{0435}\x{043B}\x{044C}\x{043D}\x{044B}\x{0439} \x{0442}\x{0440}\x{0430}\x{0444}\x{0438}\x{043A}"});
my $byte_definition=$wide_definition;
utf8::encode($byte_definition);
my (@signature_warnings,$wide_signature);
{
    local $SIG{__WARN__}=sub { push @signature_warnings,@_ };
    $wide_signature=$client->_addon_signature(7,10,20,$wide_definition);
}
is(scalar @signature_warnings,0,'localized addon definitions do not trigger Digest wide-character warnings');
is($wide_signature,$client->_addon_signature(7,10,20,$byte_definition),'UTF-8 and decoded JSON representations produce the same addon signature');
like($wide_signature,qr/\A[0-9a-f]{64}\z/,'localized addon signature remains a SHA-256 HMAC');
sub order_settings { JSON::PP::encode_json({remna_addon=>{target=>10,definition=>$definition,signature=>$signature}}) }
$rows{11}={user_service_id=>11,user_id=>7,service_id=>20,settings=>order_settings()};
$lock_available=1;
$paid=0;
eval { $client->fulfill_addon(order_id=>11) };
like($@,qr/Payment required/,'unpaid order cannot grant an addon');
$paid=1;
my $bad=JSON::PP::decode_json($rows{11}{settings});$bad->{remna_addon}{target}=99;
$rows{11}{settings}=JSON::PP::encode_json($bad);
eval { $client->fulfill_addon(order_id=>11) };
like($@,qr/Invalid addon signature/,'tampered target rejected');
$rows{11}{settings}=order_settings();
$lock_available=0;
eval { $client->fulfill_addon(order_id=>11) };
like($@,qr/busy/,'cannot grant without exclusive target lock');
$lock_available=1;
$fail_patch=1;
eval { $client->fulfill_addon(order_id=>11) };
like($@,qr/patch failed/,'upstream failure propagates to local task');
my ($failed_task_status,$failed_task_answer)=$client->task_fulfill_addon(bless({settings=>{user_service_id=>11}},'FakeTask'));
is($failed_task_status,0,'native spool handler keeps unconfirmed fulfillment in retryable failure state');
like($failed_task_answer->{error},qr/patch failed/i,'failed task reports confirmation error for spool history');
ok(!$main::order_removed,'order is kept while the expansion is unconfirmed');
my $ledger=$ledger{11};
is(JSON::PP::decode_json($ledger->{desired})->{trafficLimitBytes},1500,'absolute desired limit stored before external write');
ok(!$ledger->{applied},'failed write not marked applied');
# Simulate API committing but its HTTP response being lost.
$client->{user}={id=>123,trafficLimitBytes=>1500};
$fail_patch=0;
$r=$client->fulfill_addon(order_id=>11);
ok($r->{ok},'retry completes paid fulfillment');
my ($task_status,$task_answer)=$client->task_fulfill_addon(bless({settings=>{user_service_id=>11}},'FakeTask'));
is($task_status,1,'native spool handler maps confirmed fulfillment to task success');
like($task_answer->{result},qr/confirmed/i,'native task returns an actionable success result');
is($main::order_removed,1,'confirmed add-on order is removed');
{
    local $main::order_status='PROGRESS';
    my ($status)=$client->task_fulfill_addon(bless({settings=>{user_service_id=>11}},'FakeTask'));
    is($status,0,'removal is retried while activation is still in progress');
    is($main::order_removed,1,'order in progress is not removed');
}
is($client->{user}{trafficLimitBytes},1500,'retry does not grant duplicate traffic');
is($last_patch->{id},123,'Remnawave user update uses the API numeric id');
is($last_patch->{trafficLimitBytes},1500,'Remnawave PATCH uses OpenAPI trafficLimitBytes field');
ok(!exists($last_patch->{settings}),'SHM settings are not sent as unsupported Remnawave fields');
# Retry an absolute receipt when the first write never reached Remnawave.
$ledger{11}{applied}=0;
$client->{user}={id=>123,trafficLimitBytes=>1000};
my ($retry_status)=$client->task_fulfill_addon(bless({settings=>{user_service_id=>11}},'FakeTask'));
is($retry_status,1,'spool retry succeeds after a PATCH that never applied');
is($client->{user}{trafficLimitBytes},1500,'retry sends the original absolute traffic limit');
ok($ledger{11}{applied},'successful retry closes the paid receipt');

$count=scalar grep { ($_->{method} || '') eq 'patch' } @requests;
$r=$client->fulfill_addon(order_id=>11);
ok($r->{already_applied},'completed order recognized');
is(scalar(grep { ($_->{method} || '') eq 'patch' } @requests),$count,'completed order sends no further mutation');
ok($ledger{11}{applied},'independent ledger confirms applied order');
my $saved_settings=JSON::PP::decode_json($rows{10}{settings});
is($saved_settings->{trafficLimitBytes},1500,'traffic limit is mirrored to the SHM service settings');

$ledger{99}={order_id=>99,user_id=>7,target_id=>10,signature=>$signature,
    desired=>JSON::PP::encode_json({id=>123,trafficLimitBytes=>1500}),applied=>0};
$rows{99}={user_service_id=>99,user_id=>7,service_id=>20,settings=>order_settings()};
$rows{12}={user_service_id=>12,user_id=>7,service_id=>20,settings=>order_settings()};
my $patches_before_pending=scalar grep {($_->{method} || '') eq 'patch'} @requests;
$r=$client->fulfill_addon(order_id=>12);
ok($r->{ok},'later addon automatically recovers its pending predecessor and then completes');
ok($ledger{99}{applied},'predecessor ledger is reconciled before the later grant');
is($client->{user}{trafficLimitBytes},2000,'serialized addons preserve both paid traffic increments');
is(scalar(grep {($_->{method} || '') eq 'patch'} @requests),$patches_before_pending+1,'predecessor recovery does not reapply an already committed API patch');
$ledger{98}={order_id=>98,user_id=>7,target_id=>10,signature=>$signature,
    desired=>JSON::PP::encode_json({id=>123,trafficLimitBytes=>2000}),applied=>0};
$rows{15}={user_service_id=>15,user_id=>7,service_id=>20,settings=>order_settings()};
$r=$client->fulfill_addon(order_id=>15);
ok($r->{ok},'orphan pending ledger is recovered without the removed SHM addon order');
ok($ledger{98}{applied},'orphan predecessor is marked applied after upstream confirmation');
is(JSON::PP::decode_json($rows{10}{settings})->{trafficLimitBytes},2500,
    'orphan predecessor and the current paid order mirror absolute traffic limits');
$ledger{96}={order_id=>96,user_id=>7,target_id=>10,signature=>$signature,
    desired=>JSON::PP::encode_json({id=>123,trafficLimitBytes=>2500}),applied=>0};
$client->{user}={id=>123,trafficLimitBytes=>2500,hwidDeviceLimit=>3};
$r=$client->fulfill_addon(order_id=>96);
ok($r->{recovered} && $ledger{96}{applied},'retry of a removed-order task reconciles directly from its pending ledger');
$ledger{94}={order_id=>94,user_id=>7,target_id=>10,signature=>$signature,
    desired=>JSON::PP::encode_json({id=>123,trafficLimitBytes=>2000}),applied=>0};
$r=$client->fulfill_addon(order_id=>94);
ok($r->{recovered} && $ledger{94}{applied},'older pending traffic receipt is closed when a newer limit is already present');
is($client->{user}{trafficLimitBytes},2500,'replaying an older receipt never rolls back a newer traffic limit');
$ledger{93}={order_id=>93,user_id=>7,target_id=>10,signature=>$signature,
    desired=>JSON::PP::encode_json({id=>123,trafficLimitBytes=>2000}),applied=>0};
$client->{user}{trafficLimitBytes}=0;
my $patch_count_before_unlimited_recovery=scalar grep {($_->{method} || '') eq 'patch'} @requests;
$r=$client->fulfill_addon(order_id=>93);
ok($r->{recovered} && $ledger{93}{applied},'unlimited upstream traffic closes an older finite receipt safely');
is($client->{user}{trafficLimitBytes},0,'unlimited traffic is never downgraded by stale addon recovery');
is(scalar(grep {($_->{method} || '') eq 'patch'} @requests),$patch_count_before_unlimited_recovery,
    'unlimited traffic recovery sends no downgrade PATCH');
$ledger{95}={order_id=>95,user_id=>7,target_id=>10,signature=>$signature,
    desired=>JSON::PP::encode_json({id=>123,hwidDeviceLimit=>6}),applied=>0};
$rows{95}={user_service_id=>95,user_id=>7,service_id=>20,status=>'REMOVED',settings=>order_settings()};
$r=$client->fulfill_addon(order_id=>95);
ok($r->{recovered} && $ledger{95}{applied},'REMOVED SHM addon order recovers its paid HWID entitlement');
is($client->{user}{hwidDeviceLimit},6,'removed-order recovery applies and confirms the absolute HWID limit');
my $patch_count_after_removed_recovery=scalar grep {($_->{method} || '') eq 'patch'} @requests;
$r=$client->fulfill_addon(order_id=>95);
ok($r->{already_applied},'replaying a recovered removed-order task is idempotent');
is(scalar(grep {($_->{method} || '') eq 'patch'} @requests),$patch_count_after_removed_recovery,
    'idempotent removed-order replay does not repeat the Remnawave patch');
$ledger{97}={order_id=>97,user_id=>7,target_id=>10,signature=>$signature,
    desired=>JSON::PP::encode_json({id=>123,trafficLimitBytes=>2000}),applied=>0};
$rows{16}={user_service_id=>16,user_id=>7,service_id=>20,settings=>order_settings()};
$ledger{97}{user_id}=99;
eval { $client->_recover_pending_addon(order_id=>97,target_id=>10) };
like($@,qr/not found for current user|belongs to another user/,
    'foreign pending ledger cannot be replayed by the current user');
delete $ledger{97};
$rows{10}{status}='BLOCK';
eval { $client->fulfill_addon(order_id=>12) };
like($@,qr/Active target required/,'blocked target cannot receive a paid grant');

# Compile every method of the existing module as well, with infrastructure imports
# stripped. Runtime adapters remain covered by the SHM container integration test.
open my $fh,'<','server/app/lib/Core/Remnawave.pm' or die $!;
my $source=do {local $/; <$fh>};
$source =~ s/^package Core::Remnawave;/package CompileRemnawave;/m;
$source =~ s/^use [^;]+;//mg;
my $compiled=eval $source;
ok($compiled,'complete Remnawave source compiles with infrastructure stubbed') or diag $@;

my ($binding)=$source =~ /(sub _remna_id \{.*?)(?=\nsub )/s;
{
    package BindingClient;
    use Digest::SHA qw(sha256_hex);
    use URI::Escape qw(uri_escape_utf8);
    sub _cfg { {url=>'https://panel.example',api_token=>'secret',name_prefix=>'user_'} }
    sub user_id { 7 }
    sub cache { $_[0]{cache} }
    sub _request { $_[0]{last_path}=$_[2]; return {response=>{id=>123,username=>$_[0]{wrong} ? 'other' : 'user_10'}} }
}
eval 'package BindingClient; '.$binding;
die $@ if $@;
my $bound=bless {cache=>bless({},'FakeCache')},'BindingClient';
is($bound->_remna_id($rows{10}),123,'binding resolves numeric id by server-generated username');
like($bound->{last_path},qr{/by-username/user_10$},'binding uses owned service id');
$bound->{cache}=bless {},'FakeCache';$bound->{wrong}=1;
eval {$bound->_remna_id($rows{10})};
like($@,qr/Unexpected Remnawave username/,'mismatched upstream account rejected');

$r=$client->api_rotate_subscription(user_service_id=>10);
ok($r->{ok},'rotation confirmed');
is($r->{url},'https://access.example/new','new subscription returned');
my ($revoke)=grep { $_->{path} =~ /actions\/revoke$/ } @requests;
is(JSON::PP::encode_json($revoke->{content}),'{"revokeOnlyPasswords":false}','revoke rotates subscription and credentials together');
is($client->srv('storage')->read(name=>'vpn_mrzb_10')->{subscriptionUrl},$r->{url},'canonical storage updated to replacement URL');
ok(!defined $client->api_rotate_subscription(user_service_id=>999),'foreign subscription cannot be revoked');
$client->api_rotate_subscription(user_service_id=>10);
$client->api_rotate_subscription(user_service_id=>10);
$count=scalar grep { $_->{path} =~ /actions\/revoke$/ } @requests;
ok(!defined $client->api_rotate_subscription(user_service_id=>10),'fourth rotation is rate limited');
is(scalar(grep { $_->{path} =~ /actions\/revoke$/ } @requests),$count,'rate limited revoke never reaches upstream');
$r=$client->api_subscription_access(user_service_id=>10);
is($r->{url},'https://access.example/new','uncertain revoke can recover current link without another mutation');

$rows{10}{status}='ACTIVE';$rows{10}{settings}='{}';delete $ledger{99};
$client->{user}={id=>123,hwidDeviceLimit=>3,trafficLimitBytes=>1500,activeInternalSquads=>[{uuid=>'11111111-1111-4111-8111-111111111111'}]};
$definition=JSON::PP::encode_json({type=>'devices',amount=>2});
$signature=$client->_addon_signature(7,10,20,$definition);
$rows{13}={user_service_id=>13,user_id=>7,service_id=>20,settings=>order_settings()};
$fail_settings_save=1;
eval { $client->fulfill_addon(order_id=>13) };
like($@,qr/settings save failed/,'failed SHM settings mirror keeps the addon pending');
is($client->{user}{hwidDeviceLimit},5,'upstream limit was applied before local mirror failed');
ok(!$ledger{13}{applied},'addon stays retryable until SHM settings are saved');
$fail_settings_save=0;
my $patches_before_retry=scalar grep {($_->{method} || '') eq 'patch'} @requests;
ok($client->fulfill_addon(order_id=>13)->{ok},'retry reconciles the upstream target and completes local mirror');
is(scalar(grep {($_->{method} || '') eq 'patch'} @requests),$patches_before_retry,'recovery does not apply the device increment twice');
is(JSON::PP::decode_json($rows{10}{settings})->{hwidDeviceLimit},5,'recovery stores confirmed device limit in SHM settings');
delete $ledger{13};
$rows{10}{settings}='{}';
$client->{user}{hwidDeviceLimit}=3;
ok($client->fulfill_addon(order_id=>13)->{ok},'paid device expansion applied');
is($client->{user}{hwidDeviceLimit},5,'device count increased by purchased amount');
is(JSON::PP::decode_json($rows{10}{settings})->{hwidDeviceLimit},5,'device limit is mirrored to the SHM service settings');
$rows{10}{config}=JSON::PP::encode_json({hwidDeviceLimit=>2,data_limit=>100});
$rows{10}{settings}='{}';
$client->{user}={id=>123,hwidDeviceLimit=>0,trafficLimitBytes=>0};
$definition=JSON::PP::encode_json({type=>'traffic',amount=>1073741824});
$signature=$client->_addon_signature(7,10,20,$definition);
$rows{16}={user_service_id=>16,user_id=>7,service_id=>20,settings=>order_settings()};
ok($client->fulfill_addon(order_id=>16)->{ok},'paid traffic addon initializes missing upstream limits from its SHM tariff');
is($client->{user}{trafficLimitBytes},101*1073741824,'paid traffic addon adds purchased bytes to the tariff base limit');
is(JSON::PP::decode_json($rows{10}{settings})->{trafficLimitBytes},101*1073741824,'resolved tariff base plus traffic purchase is saved to the primary SHM service');
delete $ledger{16};
$rows{10}{settings}='{}';
$rows{10}{config}='{}';
$client->{user}={id=>123,activeInternalSquads=>['11111111-1111-4111-8111-111111111111']};
$definition=JSON::PP::encode_json({type=>'locations',squad_uuid=>'22222222-2222-4222-8222-222222222222'});
$signature=$client->_addon_signature(7,10,20,$definition);
$rows{14}={user_service_id=>14,user_id=>7,service_id=>20,settings=>order_settings()};
ok($client->fulfill_addon(order_id=>14)->{ok},'paid location expansion applied');
is_deeply($client->{user}{activeInternalSquads},['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'],'adding a location preserves previous squads');
is_deeply(JSON::PP::decode_json($rows{10}{settings})->{activeInternalSquads},['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'],'locations are mirrored to the SHM service settings');

open $fh,'<','server/app/lib/Core/Service.pm' or die $!;
my $service_source=do {local $/; <$fh>};
my ($catalog)=$service_source =~ /(sub api_price_list \{.*?)(?=\nsub )/s;
my ($is_addon)=$service_source =~ /(sub is_remna_addon \{.*?)(?=\n#)/s;
{
    package CatalogClient;
    sub get_service { $main::services{$_[0]} }
    sub id { 20 }
    sub price_list { ({service_id=>2},{service_id=>20}) }
}
eval 'package CatalogClient; '.$catalog.$is_addon;
die $@ if $@;
$configured_addons=[{service_id=>20}];
my $catalog_client=bless {},'CatalogClient';
my @catalog=$catalog_client->api_price_list;
is_deeply(\@catalog,[{service_id=>2}],'addons excluded from normal tariff catalog');
ok($catalog_client->is_remna_addon,'configured addon service identified');

open $fh,'<','server/app/lib/Core/USObject.pm' or die $!;
my $us_source=do {local $/; <$fh>};
my ($safe_order)=$us_source =~ /(sub create_for_api_safe \{.*?)(?=\nsub )/s;
{
    package SafeOrderClient;
    sub get_service { $main::services{$_[0]} }
    sub report { $main::services{report} }
    sub create_for_api { die 'Unsafe generic creation reached' }
}
$services{service}=$catalog_client;
eval 'package SafeOrderClient; '.$safe_order;
die $@ if $@;
ok(!defined(bless({},'SafeOrderClient')->create_for_api_safe(service_id=>20)),'direct generic addon order rejected before billing');


# Server changes are tariff-bound and preserve paid/unmanaged squads.
$configured_addons=[];
$server_choices=[
 {key=>'berlin',title=>'Berlin',tariff_ids=>[2],squad_uuids=>['11111111-1111-4111-8111-111111111111']},
 {key=>'paris',title=>'Paris',tariff_ids=>[2],squad_uuids=>['33333333-3333-4333-8333-333333333333']},
 {key=>'premium',title=>'Premium',tariff_ids=>[99],squad_uuids=>['44444444-4444-4444-8444-444444444444']},
];
$client->{user}={id=>123,activeInternalSquads=>['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222']};
$client->_cabinet_invalidate($rows{10},123);
$r=$client->api_cabinet(user_service_id=>10,section=>'nodes');
is(scalar @{$r->{server_options}},2,'only own tariff server choices returned');
ok($r->{server_options}[0]{selected},'current server choice derived from actual user squads');
$count=scalar @requests;
ok(!defined $client->api_select_server(user_service_id=>10,server=>'premium'),'other tariff server denied');
is(scalar @requests,$count,'forbidden server makes no upstream call');
ok(!defined $client->api_select_server(user_service_id=>999,server=>'paris'),'foreign service server change denied');
ok($client->api_select_server(user_service_id=>10,server=>'paris')->{ok},'server selection confirmed');
is_deeply($client->{user}{activeInternalSquads},['22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'],'server switching retains purchased location and replaces only managed pool');
ok($client->api_select_server(user_service_id=>10,server=>'paris')->{ok},'retrying same selection is idempotent');
$configured_addons=[{type=>'locations',squad_uuid=>'33333333-3333-4333-8333-333333333333'}];
$count=scalar @requests;
ok(!defined $client->api_select_server(user_service_id=>10,server=>'berlin'),'paid and free pool overlap rejected');
is(scalar @requests,$count,'overlap causes no upstream write');
$configured_addons=[{type=>'devices'}];
$ledger{99}={order_id=>99,user_id=>7,target_id=>10,applied=>0};
ok(!defined $client->api_select_server(user_service_id=>10,server=>'berlin'),'pending paid mutation blocks server change');
delete $ledger{99};
$configured_addons=[];
$fail_patch=1;
ok(!defined $client->api_select_server(user_service_id=>10,server=>'berlin'),'failed selection not reported as success');
$fail_patch=0;

{
 package AddonPlan;
 sub get_period { $_[0]{period} || 0 }
 sub get_cost { 100 }
 sub get { {category=>'remna_addon'} }
 sub price_list_check_allow_to_order { 1 }
}
$services{service}=bless {},'AddonPlan';
$configured_addons=[{key=>'devices',title=>'Devices',service_id=>20,type=>'devices',amount=>2,tariff_ids=>[2]}];
$client->{user}={id=>123,hwidDeviceLimit=>0,trafficLimitBytes=>1000};
$client->_cabinet_invalidate($rows{10},123);
$r=$client->api_addons(user_service_id=>10);
is(scalar @{$r->{addons}},0,'unlimited device expansion is hidden instead of shown as unavailable');
like($r->{unavailable}{devices},qr/hwidDeviceLimit/,'unlimited profile reason is returned');
$rows{10}{config}=JSON::PP::encode_json({hwidDeviceLimit=>3});
$client->_cabinet_invalidate($rows{10},123);
$r=$client->api_addons(user_service_id=>10);
is(scalar @{$r->{addons}},1,'tariff device limit enables expansion when the upstream profile is not initialized yet');
is($r->{addons}[0]{current_limit},3,'current device limit is displayed from the service tariff fallback');
$rows{10}{config}='{}';
$client->_cabinet_invalidate($rows{10},123);
$services{service}{period}=1;
$client->{user}{hwidDeviceLimit}=3;
$client->_cabinet_invalidate($rows{10},123);
$r=$client->api_addons(user_service_id=>10);
is(scalar @{$r->{addons}},0,'recurring SHM product is hidden instead of shown as unavailable');
$services{service}{period}=0;
$r=$client->api_addons(user_service_id=>10);
is(scalar @{$r->{addons}},1,'valid one-time product is available');
ok(!exists $r->{unavailable}{devices},'valid addon has no unavailable reason');
ok(!exists $r->{addons}[0]{unavailable_reason},'available product has no disabled-state message');
$client->{db}{missing}=1;
$r=$client->api_addons(user_service_id=>10);
ok(@{$r->{setup_issues}},'missing ledger reported before purchase');
is(scalar @{$r->{addons}},0,'addons are hidden until the durable ledger exists');
ok(!defined $client->api_purchase_addon(user_service_id=>10,addon=>'devices'),'missing ledger prevents creation of charged order');
$client->{db}{missing}=0;
$addon_task_queued=0;
$r=$client->api_purchase_addon(user_service_id=>10,addon=>'devices');
is($r->{order_id},88,'valid expansion creates SHM order');
is($r->{paid},1,'SHM paid state returned separately from application state');
ok(!$addon_task_queued,'cabinet request leaves fulfillment to the SHM billing lifecycle');
my $queued=$client->queue_addon_fulfillment(order_id=>88);
ok($queued->{queued},'paid billing lifecycle queues native fulfillment task');
is($queued_task->{event}{method},'task_fulfill_addon','paid expansion queues native server handler');
is($queued_task->{event}{kind},'Remnawave','native task dispatches to Remnawave module');
is($queued_task->{user_id},7,'native task carries the order owner explicitly');
is($queued_task->{user_service_id},88,'native task is linked to the exact SHM order');
ok(!exists $queued_task->{settings}{template_id},'fulfillment does not depend on a manually installed template');
$paid=0;
ok(!$client->queue_addon_fulfillment(order_id=>88),'unpaid addon order is not queued');
$paid=1;

$configured_addons=[{key=>'main_as_addon',title=>'Wrong tariff',service_id=>2,type=>'devices',amount=>1,tariff_ids=>[2]}];
$r=$client->api_addons(user_service_id=>10);
is(scalar @{$r->{addons}},0,'main tariff ID is not shown as an addon');
like($r->{unavailable}{main_as_addon},qr/ID/,'tariff exclusion reason is returned');
ok(!defined $client->api_purchase_addon(user_service_id=>10,addon=>'main_as_addon'),'main tariff cannot be purchased as an addon');

$configured_addons=[{key=>'bad_location',title=>'Free server',service_id=>20,type=>'locations',squad_uuid=>'33333333-3333-4333-8333-333333333333',tariff_ids=>[2]}];
$r=$client->api_addons(user_service_id=>10);
is(scalar @{$r->{addons}},0,'paid location is removed from the customer cabinet');
$count=scalar @requests;
ok(!defined $client->api_purchase_addon(user_service_id=>10,addon=>'bad_location'),'location cannot create a paid order from the cabinet');
is(scalar @requests,$count,'location purchase is denied before upstream mutation');
$configured_addons=[{key=>'devices',title=>'Devices',service_id=>20,type=>'devices',amount_per_unit=>1,min_quantity=>1,max_quantity=>10,tariff_ids=>[2]}];
$paid=0;
$r=$client->api_purchase_addon(user_service_id=>10,addon=>'devices',quantity=>3);
is($r->{order_id},88,'constructor creates SHM order');
is($services{USObject}{created}{qnt},3,'billing receives selected quantity');
is($services{USObject}{created}{auto_bill},1,'SHM attempts to charge the account balance automatically');
is($r->{total},105,'server returns SHM-calculated withdrawal total');
is($r->{topup_amount},85,'server reports amount needed to cover insufficient balance');
my $snapshot=JSON::PP::decode_json($services{USObject}{created}{settings}{remna_addon}{definition});
is($snapshot->{amount},3,'signed entitlement matches selected device count');
is($snapshot->{quantity},3,'quantity is preserved in signed snapshot');
for my $invalid (0,-1,1.5,11,'abc') {
    ok(!defined $client->api_purchase_addon(user_service_id=>10,addon=>'devices',quantity=>$invalid),'invalid constructor quantity rejected');
}
is($client->_addon_units({amount=>2})->{max_quantity},1,'legacy fixed bundles remain one unit');
is($client->_addon_units({amount_per_unit=>1073741824,max_quantity=>100},5)->{amount},5368709120,'traffic units converted to exact byte entitlement');

is($client->_addon_units({type=>'devices',amount_per_unit=>25},1)->{amount},1,'one device adds one HWID slot');
is($client->_addon_units({type=>'devices',amount_per_unit=>25},3)->{amount},3,'HWID increment matches quantity');

done_testing;
