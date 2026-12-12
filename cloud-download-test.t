use strict;
use warnings;
use Test::More;

sub source {
    open my $fh, '<', shift or die $!;
    return do { local $/; <$fh> };
}
my $cloud = source('server/app/lib/Core/Cloud.pm');
my ($error_method) = $cloud =~ /^(sub response_error [{].*?^[}])/ms;
eval 'package TestCloud; ' . $error_method;
die $@ if $@;
my $jobs = source('server/app/lib/Core/Cloud/Jobs.pm');
my ($download) = $jobs =~ /^(sub job_download_paystem [{].*?^[}])/ms;
eval 'package TestCloud; use constant SUCCESS => 1; use constant FAIL => 0; ' . $download;
die $@ if $@;
{
    package TestCloud;
    sub get_auth_header { 'test' }
    sub ps_file_name { 'unused.cgi' }
    sub cloud_request { $_[0]{response} }
    package TestTask;
    sub settings { { ps_name => 'wallet', arch => 'x86_64' } }
    package TestResponse;
    sub code { $_[0]{code} }
    sub json_content { $_[0]{json} }
    sub decoded_content { '<html>504 Gateway Time-out</html>' }
}
my $service = bless {}, 'TestCloud';
my $task = bless {}, 'TestTask';
for my $code (408, 429, 500, 502, 503, 504) {
    $service->{response} = bless { code => $code }, 'TestResponse';
    my ($status, $data) = $service->job_download_paystem($task);
    is $status, 0, "HTTP $code remains retryable by Spool";
    is $data->{retryable}, 1, 'temporary failure recorded';
    is $data->{error}, "Cloud request failed (HTTP $code)", 'HTML excluded from error';
}
$service->{response}{json} = { error => 'Account restricted' };
is $service->response_error($service->{response}), 'Account restricted', 'JSON error preserved';
is $service->response_error(undef), 'Cloud service unavailable', 'missing response handled';
my $logger = source('server/app/lib/Core/System/Logger.pm');
my ($overload) = $logger =~ /^(use overload .*;)/m;
eval 'package TestLogger; ' . $overload;
die $@ if $@;
my $object = bless {}, 'TestLogger';
is "$object", '', 'template does not render logger memory address';
ok $object, 'logger remains true for existing callers';
done_testing;
