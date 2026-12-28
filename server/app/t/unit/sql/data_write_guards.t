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
    sub now { return }
    sub decode_json { return }
    sub dots_str_to_sql { return }
    sub import {
        no strict 'refs';
        my $caller = caller;
        for my $name (@_[1 .. $#_]) {
            *{"${caller}::$name"} = \&{$name};
        }
    }
    package Core::System::ServiceManager;
    sub get_service { return }
    sub logger { return bless {}, 'TestLogger' }
    sub import {
        no strict 'refs';
        my $caller = caller;
        *{"${caller}::get_service"} = \&get_service;
        *{"${caller}::logger"} = \&logger;
    }
}

{
    package TestLogger;
    sub debug { return 1 }
}

use Core::Sql::Data;

# The unit-test service manager stub does not register a logger instance.
# Supply the minimal interface exposed by the production logger service.
{
    no warnings 'redefine';
    *Core::Sql::Data::logger = sub { return bless {}, 'TestLogger' };
}

my $data = Core::Sql::Data->new;

eval { $data->_set(table => 'users', where => { user_id => 7 }) };
like($@, qr/No fields to update/, 'empty UPDATE is rejected before SQL execution');

eval { $data->_set(table => 'users', user_id => 7) };
like($@, qr/UPDATE requires a WHERE condition/, 'unscoped UPDATE is rejected before SQL execution');

eval { $data->delete(table => 'users') };
like($@, qr/DELETE requires a WHERE condition/, 'unscoped checked DELETE is rejected before SQL execution');

done_testing();
