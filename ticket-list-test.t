use strict;
use warnings;
use utf8;
use Test::More;
use lib 'server/app/lib';

BEGIN {
    $INC{'Core/Base.pm'} = 1;
    $INC{'Core/Utils.pm'} = 1;
    $INC{'Core/System/ServiceManager.pm'} = 1;
    package Core::Base;
    sub import {}
    package Core::Utils;
    sub import {}
    package Core::System::ServiceManager;
    sub import {}
}

use Core::Ticket;

{
    package TicketListDB;
    sub selectall_arrayref {
        my ($self, $sql, $attributes, @bind) = @_;
        push @{$self->{queries}}, [$sql, \@bind];

        if ($sql =~ /FROM tickets t/) {
            return [
                { ticket_id => 20, user_id => 7, subject => 'Первый тикет' },
                { ticket_id => 21, user_id => 7, subject => 'Второй тикет' },
            ];
        }
        if ($sql =~ /FROM ticket_messages WHERE ticket_id IN/) {
            return [
                { message_id => 101, ticket_id => 20, message => 'Вопрос' },
                { message_id => 102, ticket_id => 20, message => 'Уточнение' },
                { message_id => 103, ticket_id => 21, message => 'Другой вопрос' },
            ];
        }
        if ($sql =~ /JOIN ticket_message_media/) {
            return [
                { message_id => 101, id => 501, name => 'one.png', mime_type => 'image/png', size => 10, created => '2026-12-14 10:00:00' },
                { message_id => 101, id => 502, name => 'two.png', mime_type => 'image/png', size => 20, created => '2026-12-14 10:01:00' },
            ];
        }
        die "Unexpected query: $sql";
    }
    package TicketListFixture;
    our @ISA = ('Core::Ticket');
    sub dbh { $_[0]{db} }
    sub user_id { 7 }
}

my $db = bless { queries => [] }, 'TicketListDB';
my $tickets = Core::Ticket::api_list(bless({ db => $db }, 'TicketListFixture'));

is(scalar @$tickets, 2, 'list returns the user tickets');
is(scalar @{$db->{queries}}, 3, 'ticket, message, and attachment data load in three queries');
is_deeply([map { $_->{ticket_id} } @{$db->{queries}[0][1]}], [7], 'ticket list remains scoped to the current user');
is_deeply([map { $_->{ticket_id} } @{$tickets->[0]{messages}}], [20, 20], 'first ticket receives its own messages');
is_deeply([map { $_->{ticket_id} } @{$tickets->[1]{messages}}], [21], 'second ticket receives its own messages');
is_deeply([map { $_->{id} } @{$tickets->[0]{messages}[0]{media}}], [501, 502], 'multiple attachments remain attached to one message');
is_deeply($tickets->[0]{messages}[1]{media}, [], 'messages without attachments return an empty media list');
is_deeply($tickets->[1]{messages}[0]{media}, [], 'tickets without attachments return an empty media list');
ok(!exists $tickets->[0]{messages}[0]{media}[0]{message_id}, 'media response shape does not expose the join key');

done_testing();
