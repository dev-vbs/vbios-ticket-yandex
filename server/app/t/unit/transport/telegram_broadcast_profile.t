use v5.14;
use warnings;

use Test::More;
use Core::Transport::Telegram;

my $available = \&Core::Transport::Telegram::_telegram_profile_available;

ok( !$available->( {}, 'telegram_bot' ), 'no telegram settings -> unavailable' );
ok( !$available->( { telegram => {} }, 'telegram_bot' ), 'empty telegram settings -> unavailable' );

ok(
    $available->(
        { telegram => { chat_id => 1242405987, user_id => 8357977246 } },
        '8357977246',
    ),
    'legacy top-level chat_id is delivered even when broadcast_profile is a bot id',
);

ok(
    $available->(
        {
            telegram => {
                user_id => 8357977246,
                vBios_BOT => { chat_id => 1242405987, status => 'member' },
            },
        },
        'vBios_BOT',
    ),
    'matching nested profile is available',
);

ok(
    $available->(
        {
            telegram => {
                vBios_BOT => { chat_id => 1242405987, status => 'member' },
            },
        },
        '8357977246',
    ),
    'user with another profile name is still considered available',
);

ok(
    !$available->(
        {
            telegram => {
                vBios_BOT => { chat_id => 1242405987, status => 'kicked' },
            },
        },
        'vBios_BOT',
    ),
    'requested profile that blocked the bot is skipped',
);

ok(
    !$available->(
        {
            telegram => {
                vBios_BOT => { status => 'member' },
            },
        },
        'vBios_BOT',
    ),
    'profile without chat_id is skipped',
);

done_testing();

