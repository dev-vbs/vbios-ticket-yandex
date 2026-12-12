use strict;
use warnings;
use utf8;
use Test::More;
use Digest::SHA qw(sha256);
use Encode qw(encode_utf8);

open my $fh, '<:encoding(UTF-8)', 'server/app/lib/Core/Transport/Telegram.pm' or die $!;
my $source = do { local $/; <$fh> };
my ($bot) = $source =~ /^(sub bot \{.*?^\})/ms;
die 'Missing Telegram bot method' unless $bot;
eval 'package TestTransport; ' . $bot;
die $@ if $@;

{
    package TestTransport;
    sub template { 1 }
    sub profile_name { 'test' }
    sub chat_id { 123 }
    sub user { $_[0] }
    sub id { 42 }
    sub exec_template { ++$_[0]{deliveries} }
    sub cache { $main::cache }
    sub sha256 { Digest::SHA::sha256($_[0]) }
    sub encode_utf8 { Encode::encode_utf8($_[0]) }

    package TestCache;
    sub redis { $_[0] }
    sub set {
        my ($self, $key) = @_;
        return if $self->{$key};
        return $self->{$key} = 1;
    }
    sub get { $_[0]{$_[1]} }
}

our $cache = bless {}, 'TestCache';
my $transport = bless {}, 'TestTransport';
my $args = ['Услуга активирована 🔔'];
is $transport->bot('telegram_bot', 'notification:activate', $args), 1,
    'Unicode notification reaches the template';
is_deeply $transport->bot('telegram_bot', 'notification:activate', $args),
    { message => 'duplicate notification suppressed' },
    'duplicate Unicode notification is suppressed';
is $transport->bot('telegram_bot', 'notification:activate', ['Услуга продлена']), 2,
    'different Unicode notification reaches the template';

open my $telegram_fh, '<:encoding(UTF-8)', 'server/app/lib/Core/Transport/Telegram.pm' or die $!;
my $telegram_source = do { local $/; <$telegram_fh> };
my ($task_send) = $telegram_source =~ /^(sub task_send [{].*?^[}])/ms;
die 'Missing Telegram task_send method' unless $task_send;
my $profile_load = index($task_send, '$self->profile( $tpl_settings_tg->{profile} )');
my $template_render = index($task_send, 'my $message = $template->parse');
ok($profile_load >= 0 && $template_render > $profile_load,
    'template profile is loaded before render-time tg_api calls');

done_testing;
