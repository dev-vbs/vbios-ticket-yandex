use v5.14;
use strict;
use warnings;
use utf8;

use Encode qw(decode);
use JSON::PP ();
use Template;
use Template::Parser;
use Test::More;

my @files = sort grep { -f $_ } (
    glob('docs/telegram-templates/*.tt'),
    glob('docs/telegram-templates/commands/*.tt'),
);

ok( scalar(@files) > 150, 'generated templates found' );

my $parser = Template::Parser->new(
    START_TAG => '{{',
    END_TAG   => '}}',
);

for my $file ( @files ) {
    open my $fh, '<:encoding(UTF-8)', $file or die "Cannot open $file: $!";
    local $/;
    my $source = <$fh>;
    close $fh;
    my $compiled = $parser->parse( $source );
    ok( defined $compiled, "TT syntax: $file" )
        or diag( $parser->error );
}

my $tt = Template->new(
    START_TAG => '{{',
    END_TAG   => '}}',
);

my $json = JSON::PP->new->allow_nonref;
my @scenarios = (
    {
        name     => 'text broadcast',
        settings => {
            broadcast_text            => '<b>Новость</b>',
            broadcast_photo           => '',
            broadcast_button_text     => 'Главное меню',
            broadcast_button_callback => '/menu',
        },
        actions => 1,
        method  => 'sendMessage',
    },
    {
        name     => 'photo with short caption',
        settings => {
            broadcast_text            => 'Короткая подпись',
            broadcast_photo           => 'photo-file-id',
            broadcast_button_text     => 'Открыть',
            broadcast_button_callback => '/start',
        },
        actions => 1,
        method  => 'sendPhoto',
    },
    {
        name     => 'photo with long text',
        settings => {
            broadcast_text            => ( 'x' x 1100 ),
            broadcast_photo           => 'photo-file-id',
            broadcast_button_text     => 'Открыть',
            broadcast_button_callback => '/start',
        },
        actions => 2,
        methods => [ 'sendPhoto', 'sendMessage' ],
    },
);

for my $scenario ( @scenarios ) {
    my $output = '';
    my $ok = $tt->process(
        'docs/telegram-templates/telegram_broadcast.tt',
        {
            task  => { settings => $scenario->{settings} },
            toJson => sub { $json->encode( $_[0] ) },
        },
        \$output,
    );
    ok( $ok, "Render: $scenario->{name}" ) or diag( $tt->error );
    next unless $ok;

    my $data = eval { $json->decode( $output ) };
    ok( $data, "JSON: $scenario->{name}" ) or diag( $@ );
    next unless $data;

    my @actions = ref($data) eq 'HASH' ? ($data) : @$data;
    is( scalar(@actions), $scenario->{actions}, "Action count: $scenario->{name}" );
    my @methods = map { ( keys %$_ )[0] } @actions;
    if ( my $expected = $scenario->{methods} ) {
        is_deeply( \@methods, $expected, "Methods: $scenario->{name}" );
    } else {
        is( $methods[0], $scenario->{method}, "Method: $scenario->{name}" );
    }
}

subtest 'Passing code-ref through my_vars' => sub {
    my $output = '';
    my $ok = $tt->process(
        \'{{ my_vars = { tg = tg response = response } }}{{ my_vars.tg.profile_name }}|{{ my_vars.response.ok }}',
        {
            tg       => sub { { profile_name => 'bot' } },
            response => sub { { ok => 1 } },
        },
        \$output,
    );
    ok( $ok, 'template with code-ref rendered' ) or diag( $tt->error );
    is( $output, 'bot|1', 'code-ref evaluated before child template call' );
};

done_testing();
