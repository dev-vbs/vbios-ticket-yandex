use strict;
use warnings;
use Test::More;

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

use Core::Sql::Data;

my $data = Core::Sql::Data->new;

eval { $data->_set(table => 'users', where => { user_id => 7 }) };
like($@, qr/No fields to update/, 'empty UPDATE is rejected before SQL execution');

eval { $data->_set(table => 'users', user_id => 7) };
like($@, qr/UPDATE requires a WHERE condition/, 'unscoped UPDATE is rejected before SQL execution');

eval { $data->delete(table => 'users') };
like($@, qr/DELETE requires a WHERE condition/, 'unscoped checked DELETE is rejected before SQL execution');

done_testing();
