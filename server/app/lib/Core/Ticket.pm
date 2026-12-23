package Core::Ticket;

use v5.14;
use utf8;
use parent 'Core::Base';
use Core::Base;
use Core::Utils qw(decode_json);
use Core::System::ServiceManager qw(get_service logger);

sub table { 'tickets' }
sub structure {
    return {
        ticket_id => { type => 'number', key => 1 }, user_id => { type => 'number' },
        subject => { type => 'text' }, status => { type => 'text' }, priority => { type => 'text' },
        ticket_type => { type => 'text' }, user_service_id => { type => 'number' }, created => { type => 'text' },
        updated => { type => 'text' }, closed_at => { type => 'text' }, telegram_chat_id => { type => 'number' },
        telegram_thread_id => { type => 'number' }, telegram_error => { type => 'text' },
    };
}

sub _row { my ($self,$id)=@_; return $self->dbh->selectrow_hashref('SELECT t.*,p.responder FROM tickets t LEFT JOIN ticket_preferences p ON p.ticket_id=t.ticket_id WHERE t.ticket_id = ?', undef, $id) }
sub _messages {
    my ($self,$id)=@_; my $rows=$self->dbh->selectall_arrayref('SELECT * FROM ticket_messages WHERE ticket_id=? ORDER BY message_id', {Slice=>{}}, $id);
    for my $m (@$rows) { $m->{media}=$self->dbh->selectall_arrayref('SELECT m.id,m.name,m.mime_type,m.size,m.created FROM ticket_media m JOIN ticket_message_media x ON x.media_id=m.id WHERE x.message_id=? ORDER BY m.id',{Slice=>{}},$m->{message_id}) }
    return $rows;
}
sub _messages_for_tickets {
    my ($self, $tickets) = @_;
    return unless @$tickets;

    my @ticket_ids = map { $_->{ticket_id} } @$tickets;
    my $placeholders = join ',', ('?') x @ticket_ids;
    my $messages = $self->dbh->selectall_arrayref(
        "SELECT * FROM ticket_messages WHERE ticket_id IN ($placeholders) ORDER BY message_id",
        { Slice => {} },
        @ticket_ids,
    );
    my %messages_by_id;
    my %tickets_by_id = map { $_->{ticket_id} => $_ } @$tickets;

    for my $ticket (@$tickets) {
        $ticket->{messages} = [];
    }
    for my $message (@$messages) {
        $message->{media} = [];
        push @{$tickets_by_id{$message->{ticket_id}}{messages}}, $message;
        $messages_by_id{$message->{message_id}} = $message;
    }

    return unless @$messages;

    my $media = $self->dbh->selectall_arrayref(
        "SELECT x.message_id,m.id,m.name,m.mime_type,m.size,m.created FROM ticket_media m JOIN ticket_message_media x ON x.media_id=m.id JOIN ticket_messages tm ON tm.message_id=x.message_id WHERE tm.ticket_id IN ($placeholders) ORDER BY x.message_id,m.id",
        { Slice => {} },
        @ticket_ids,
    );
    for my $attachment (@$media) {
        push @{$messages_by_id{$attachment->{message_id}}{media}}, $attachment;
        delete $attachment->{message_id};
    }
}
sub _result { my ($self,$id,$full)=@_; my $r=$self->_row($id)||{}; $r->{messages}=$self->_messages($id) if $full; return $r }
sub _input { my ($self,%a)=@_; return (%a ? %a : %{$self->res||{}}) }

sub api_list {
    my ($self,%a)=@_; my $uid=$self->user_id; my $status=$a{status};
    my $sql='SELECT t.*,p.responder FROM tickets t LEFT JOIN ticket_preferences p ON p.ticket_id=t.ticket_id WHERE t.user_id=?'; my @p=($uid); if (defined $status && length $status) { $sql.=' AND t.status=?'; push @p,$status } $sql.=' ORDER BY t.updated DESC LIMIT 100';
    my $rows=$self->dbh->selectall_arrayref($sql,{Slice=>{}},@p);
    $self->_messages_for_tickets($rows);
    return wantarray ? @$rows : $rows;
}
sub api_get { my ($self,%a)=@_; my $id=$a{ticket_id}||$a{id}; my $row=$self->_row($id); die 'ticket not found' unless $row && $row->{user_id} == $self->user_id; return $self->_result($id,1) }
sub api_create {
    my ($self,%a)=@_;
    my $db=$self->dbh;
    local $db->{RaiseError}=1;
    local $db->{PrintError}=0;
    my $uid=$self->user_id;
    my $responder=($a{message} || '') =~ /(?<!\p{L})оператор(?!\p{L})/i ? 'human' : ($a{responder} || 'human');
    $self->_validate_responder($responder);
    my $subject=substr(($a{subject}//'Без темы'),0,160);
    my $msg=substr(($a{message}//''),0,10000);
    die 'message is required' unless $msg =~ /\S/;
    if ($a{user_service_id}) {
        my ($owned)=$db->selectrow_array('SELECT 1 FROM user_services WHERE user_service_id=? AND user_id=?',undef,$a{user_service_id},$uid);
        die 'service not found' unless $owned;
    }
    my $id;
    eval {
        $id=$self->add(user_id=>$uid,subject=>$subject,status=>'open',priority=>($a{priority}||'normal'),ticket_type=>($a{ticket_type}||'other'),user_service_id=>($a{user_service_id} || undef));
        die 'ticket insert failed' unless $id;
        $db->do('INSERT INTO ticket_preferences(ticket_id,responder) VALUES(?,?)',undef,$id,$responder);
        $self->_add_message($id,$uid,0,$msg,$a{media_ids});
        $db->commit or die 'Ticket commit failed';
        1;
    } or do { my $error=$@; $db->rollback; die $error; };
    $self->_notify_safe($id);
    $self->_ai_reply_safe($id);
    $db->commit;
    return $self->_result($id,1);
}
sub _notify_safe {
    my ($self,$id)=@_;
    my $row=$self->_row($id) || {};
    return if ($row->{responder} || '') eq 'ai';
    eval { $self->telegram_sync($id); $self->dbh->commit; 1 } or do {
        my $error=$@ || 'Telegram synchronization failed';
        eval {
            $self->dbh->do('UPDATE tickets SET telegram_error=? WHERE ticket_id=?',undef,substr("$error",0,255),$id);
            $self->dbh->commit;
        };
    };
}

sub _push_reply_safe {
    my ($self, $ticket_id, $message_id, $message, $source, $media_id) = @_;
    return unless ($ENV{WEB_PUSH_ENABLE} || '') eq 'true';
    return unless $ticket_id && $ticket_id =~ /^\d+$/ && $message_id && $message_id =~ /^\d+$/;

    eval {
        my $ticket = $self->_row($ticket_id);
        return unless $ticket && $ticket->{user_id} == $self->user_id;
        my $has_image = defined($media_id) && $media_id =~ /^[1-9]\d*$/;
        my $subject = $ticket->{subject} // '';
        my $reply = $message // '';
        $subject =~ s/\s+/ /g;
        $subject =~ s/^\s+|\s+$//g;
        $reply =~ s/^\s+|\s+$//g;
        $reply = '' if $has_image && $reply eq 'Изображение от поддержки';
        $subject = substr($subject, 0, 69) . '…' if length($subject) > 70;
        my $body = join "\n", grep { length } (
            $subject,
            length($reply) ? $reply : ($has_image ? '' : 'Откройте обращение, чтобы прочитать ответ.'),
            $has_image ? '📎 Изображение в обращении' : '',
        );
        my $push = $self->srv('Push') or die 'Push service unavailable';
        my $result = $push->send(
            title => ($source eq 'ai' ? 'ИИ-помощник' : 'Поддержка') . " · Тикет #$ticket_id",
            body => $body,
            url => "/tickets?ticket_id=$ticket_id",
            tag => "ticket-$ticket_id-reply-$message_id",
            ($has_image ? (media_id => $media_id) : ()),
        );
        die 'Push provider delivery failed' if ref($result) eq 'HASH' && ($result->{failed} || 0) > 0;
        1;
    } or logger->error("Ticket push notification failed for message #$message_id");
}

sub api_options {
    my $cfg=get_service('config')->data_by_name('ticket') || {};
    my $ai=$cfg->{ai} || {};
    my $has_key = (defined($ai->{api_key}) && length($ai->{api_key}))
        || (defined($ENV{TIMEWEB_AI_KEY}) && length($ENV{TIMEWEB_AI_KEY}));
    return {ai_available => (defined($ai->{enabled}) && $ai->{enabled} =~ /^(?:1|true)$/i && ($ai->{reply_mode}||'draft') eq 'auto' && $has_key) ? 1 : 0};
}
sub _validate_responder {
    my ($self,$value)=@_;
    die 'Choose ai or human' unless $value eq 'ai' || $value eq 'human';
    die 'AI assistant is not available' if $value eq 'ai' && !$self->api_options->{ai_available};
}
sub api_responder {
    my ($self,%a)=@_;
    my $id=$a{ticket_id};
    $self->_validate_responder($a{responder} || '');
    my $db=$self->dbh;
    local $db->{RaiseError}=1;
    eval {
        my $row=$db->selectrow_hashref('SELECT * FROM tickets WHERE ticket_id=? FOR UPDATE',undef,$id);
        die 'ticket not found' unless $row && $row->{user_id}==$self->user_id;
        die 'ticket closed' if $row->{status} eq 'closed' || $row->{status} eq 'archived';
        if ($a{responder} eq 'ai') {
            my ($human)=$db->selectrow_array('SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id=? AND m.is_admin<>0 AND NOT EXISTS(SELECT 1 FROM ticket_ai_jobs j WHERE j.reply_message_id=m.message_id)',undef,$id);
            die 'A staff member has already joined this ticket' if $human;
        }
        $db->do('INSERT INTO ticket_preferences(ticket_id,responder) VALUES(?,?) ON DUPLICATE KEY UPDATE responder=VALUES(responder)',undef,$id,$a{responder});
        $db->do('UPDATE tickets SET updated=NOW() WHERE ticket_id=?',undef,$id);
        $db->commit or die 'Responder commit failed';
        1;
    } or do { my $error=$@; $db->rollback; die $error; };
    # Switching to staff sends the latest user message with conversation context.
    if ($a{responder} eq 'human') {
        eval { $self->telegram_sync($id,1); $db->commit; 1 } or do {
            my $error=$@ || 'Telegram handoff failed';
            $db->do('UPDATE tickets SET telegram_error=? WHERE ticket_id=?',undef,substr($error,0,255),$id);
            $db->commit;
        };
    }
    # AI starts with the next user message; switching does not replay old requests.
    return $self->_result($id,1);
}
sub _add_message {
    my ($self,$tid,$uid,$admin,$msg,$media)=@_; my $mid=$self->dbh->do('INSERT INTO ticket_messages(ticket_id,user_id,is_admin,message) VALUES(?,?,?,?)',undef,$tid,$uid,$admin,$msg); $mid=$self->insert_id;
    for my $media_id (@{$media||[]}) { $self->dbh->do('INSERT IGNORE INTO ticket_message_media(message_id,media_id) SELECT ?,id FROM ticket_media WHERE id=? AND user_id=?',undef,$mid,$media_id,$uid) }
    $self->dbh->do('UPDATE tickets SET status=?,updated=NOW() WHERE ticket_id=?',undef,$admin?'waiting':'open',$tid); return $mid;
}
sub api_message {
    my ($self,%a)=@_;
    my $db=$self->dbh;
    local $db->{RaiseError}=1;
    local $db->{PrintError}=0;
    my $id=$a{ticket_id}||$a{id};
    die 'message is required' unless defined($a{message}) && $a{message} =~ /\S/;
    my $handoff=$a{message} =~ /(?<!\p{L})оператор(?!\p{L})/i;
    my $mid;
    eval {
        my $r=$db->selectrow_hashref('SELECT * FROM tickets WHERE ticket_id=? FOR UPDATE',undef,$id);
        die 'ticket not found' unless $r && $r->{user_id}==$self->user_id;
        die 'ticket closed' if $r->{status} eq 'closed' || $r->{status} eq 'archived';
        $db->do("INSERT INTO ticket_preferences(ticket_id,responder) VALUES(?,'human') ON DUPLICATE KEY UPDATE responder='human'",undef,$id) if $handoff;
        $mid=$self->_add_message($id,$self->user_id,0,substr($a{message},0,10000),$a{media_ids});
        $db->commit or die 'Message commit failed';
        1;
    } or do { my $error=$@; $db->rollback; die $error; };
    if ($handoff) {
        eval { $self->telegram_sync($id,1); $db->commit; 1 } or do {
            $db->do('UPDATE tickets SET telegram_error=? WHERE ticket_id=?',undef,'Operator handoff delivery failed',$id);
            $db->commit;
        };
    } else { $self->_notify_safe($id); }
    $self->_ai_reply_safe($id);
    $db->commit;
    return $db->selectrow_hashref('SELECT * FROM ticket_messages WHERE message_id=?',undef,$mid);
}
sub api_close { my ($self,%a)=@_; my $id=$a{ticket_id}||$a{id}; my $r=$self->_row($id); die 'ticket not found' unless $r && $r->{user_id}==$self->user_id; $self->dbh->do("UPDATE tickets SET status='closed',closed_at=NOW(),updated=NOW() WHERE ticket_id=?",undef,$id); $self->dbh->commit; $self->telegram_close($id); return $self->_result($id,1) }
sub _media_storage_config {
    my $ticket_config=get_service('config')->data_by_name('ticket') || {};
    return $ticket_config->{storage} || {};
}
sub api_media {
    my ($self,%a)=@_;
    require Core::TicketStorage;
    require MIME::Base64;
    my ($bytes,$mime,$ext)=Core::TicketStorage->decode_image($a{data});
    my $cfg=$self->_media_storage_config;
    my ($storage,$key);
    if (($cfg->{provider}||'database') eq 'yandex') {
        $storage=Core::TicketStorage->new($cfg);
        $key=$storage->key($self->user_id,$ext);
        $storage->request('PUT',$cfg->{bucket},$key,$bytes,$mime);
    } elsif (($cfg->{provider}||'database') ne 'database') {
        die 'Unsupported ticket storage provider';
    }
    my $db=$self->dbh;
    local $db->{RaiseError}=1;
    local $db->{PrintError}=0;
    my $id;
    eval {
        $db->do('INSERT INTO ticket_media(user_id,name,mime_type,size,data) VALUES(?,?,?,?,FROM_BASE64(?))',
            undef,$self->user_id,substr(($a{name}||'image.'.$ext),0,255),$mime,length($bytes),MIME::Base64::encode_base64($storage?'':$bytes,''));
        $id=$self->insert_id;
        $db->do('INSERT INTO ticket_media_objects(media_id,bucket,object_key) VALUES(?,?,?)',undef,$id,$cfg->{bucket},$key) if $storage;
        $db->commit or die 'Attachment commit failed';
        1;
    } or do {
        my $error=$@;
        eval {$db->rollback};
        eval {$storage->request('DELETE',$cfg->{bucket},$key)} if $storage;
        die $error;
    };
    return $db->selectrow_hashref('SELECT id,name,mime_type,size,created FROM ticket_media WHERE id=?',undef,$id);
}
sub api_media_download {
    my ($self,%a)=@_;
    # Ownership is checked before any network request. Bucket is never public.
    my $r=$self->dbh->selectrow_hashref('SELECT * FROM ticket_media WHERE id=? AND user_id=?',undef,$a{id},$self->user_id);
    die 'Attachment not found' unless $r;
    my $object=$self->dbh->selectrow_hashref('SELECT bucket,object_key FROM ticket_media_objects WHERE media_id=?',undef,$r->{id});
    my $bytes=$r->{data};
    if ($object) {
        require Core::TicketStorage;
        my $storage=Core::TicketStorage->new($self->_media_storage_config);
        return {id=>$r->{id},name=>$r->{name},mime_type=>$r->{mime_type},url=>$storage->download_url($object->{bucket},$object->{object_key}),expires_in=>900}
            if ($a{delivery} || '') eq 'url';
        $bytes=$storage->request('GET',$object->{bucket},$object->{object_key});
    }
    require MIME::Base64;
    return {id=>$r->{id},name=>$r->{name},mime_type=>$r->{mime_type},size=>length($bytes),data=>MIME::Base64::encode_base64($bytes,'')};
}

sub _tg {
    my $self = shift;
    my $tg = get_service('Transport::Telegram') or die 'Telegram transport is unavailable';
    my $cfg = get_service('config')->data_by_name('ticket') || {};
    my $name = $cfg->{telegram_profile} || 'telegram_bot';
    my $telegram = $tg->config || {};
    my $profile = $telegram->{$name};
    die "Telegram ticket profile '$name' is not configured" unless ref($profile) eq 'HASH';
    my $token = $profile->{token};
    die "Telegram ticket token is not configured for profile '$name'" unless defined $token && length $token;
    $tg->profile($name);
    # Assign the current configured value even if a cached transport was reused.
    $tg->{token} = $token;
    return $tg;
}

# Send the owner's private profile avatar to the ticket topic once, before the
# first ticket message. The object is downloaded server-side; signed storage
# URLs and credentials are never exposed to Telegram or written to logs.
sub _telegram_owner_avatar {
    my ($self, $tg, $chat, $thread, $ticket_id, $user_id, $display) = @_;
    return unless $chat && $user_id;
    my $row = eval { $self->dbh->selectrow_hashref(
        'SELECT bucket,object_key,mime_type FROM user_avatars WHERE user_id=?', undef, $user_id
    ) };
    my $ok = eval {
        # Telegram needs a direct image URL, not the Icons8 catalog HTML page.
        my $photo_url = 'https://img.icons8.com/fluency/96/user-male-circle.png';
        if ($row && $row->{bucket} && $row->{object_key}) {
            require Core::TicketStorage;
            my $cfg = get_service('config')->data_by_name('ticket') || {};
            my $storage = Core::TicketStorage->new($cfg->{storage} || {});
            $photo_url = $storage->download_url($row->{bucket}, $row->{object_key});
        }
        my $response = $tg->http('sendPhoto', data => {
            chat_id => $chat,
            (defined $thread ? (message_thread_id => $thread) : ()),
            photo => $photo_url,
            caption => '🖼 Аватар пользователя',
        });
        my $body = eval { $response->decoded_content } || '';
        my $result = eval { decode_json($body) } || {};
        die 'avatar upload rejected' unless $result->{ok};
        1;
    };
    logger->error("Ticket $ticket_id avatar upload failed") unless $ok;
    return $ok;
}
sub _telegram_create_topic {
    my ($self, $tg, $cfg, $chat, $ticket, $display) = @_;
    my $name = sprintf('#%s · %s · ID %s · %s', $ticket->{ticket_id}, $display, $ticket->{user_id}, $ticket->{subject} || 'Без темы');
    $name =~ s/[\r\n]+/ /g;
    $name = substr($name, 0, 128);
    my $data = { chat_id => $chat, name => $name };
    if (defined $cfg->{topic_icon_color} && "$cfg->{topic_icon_color}" =~ /^\d+$/) {
        $data->{icon_color} = int($cfg->{topic_icon_color});
    }
    if (defined $cfg->{topic_icon_custom_emoji_id} && "$cfg->{topic_icon_custom_emoji_id}" =~ /^\d+$/) {
        $data->{icon_custom_emoji_id} = "$cfg->{topic_icon_custom_emoji_id}";
    }
    my $response = $tg->http('createForumTopic', chat_id => $chat, data => $data);
    my $body = eval { $response->decoded_content } || '';
    my $result = eval { decode_json($body) } || {};
    my $thread = $result->{result}{message_thread_id};
    die 'Telegram topic creation failed (chat_id=' . $chat . ', profile=' . ($cfg->{telegram_profile} || 'telegram_bot') . '): ' . ($result->{description} || 'no response')
        unless $result->{ok} && $thread && "$thread" =~ /^\d+$/;
    return int($thread);
}
sub _telegram_html {
    my ($value) = @_;
    $value = '' unless defined $value;
    $value =~ s/&/&amp;/g;
    $value =~ s/</&lt;/g;
    $value =~ s/>/&gt;/g;
    return $value;
}
sub telegram_sync {
    my ($self, $id, $handoff) = @_;
    my $cfg = get_service('config')->data_by_name('ticket') || {};
    # Keep compatibility with older vBios installations: older configs kept
    # the support group in the selected Telegram profile as `group_id` (or
    # `chat_id`) instead of ticket.id. Prefer an explicit ticket value.
    my $chat = $cfg->{id} || $cfg->{admin_chat_id};
    my $tg = $self->_tg;
    unless (defined $chat && length "$chat") {
        my $profile_name = $cfg->{telegram_profile} || 'telegram_bot';
        my $profiles = $tg->config || {};
        my $profile = ref($profiles) eq 'HASH' ? ($profiles->{$profile_name} || {}) : {};
        $chat = $profile->{group_id} || $profile->{admin_chat_id} || $profile->{chat_id};
    }
    if (defined $chat) { $chat =~ s/^\s+|\s+$//g; die 'ticket.id must be a numeric Telegram chat ID' unless $chat =~ /^-?[1-9][0-9]*$/; }
    unless ($chat) {
        $self->dbh->do('UPDATE tickets SET telegram_error=? WHERE ticket_id=?', undef, 'Telegram chat is not configured', $id);
        return;
    }
    my $r = $self->_row($id) or die 'ticket not found';
    my $m = $self->dbh->selectrow_hashref('SELECT * FROM ticket_messages WHERE ticket_id=? AND is_admin=0 ORDER BY message_id DESC LIMIT 1', undef, $id) or return;
    my $thread = $r->{telegram_thread_id};
    $chat = $r->{telegram_chat_id} if $thread && $r->{telegram_chat_id};
    my $u = $self->dbh->selectrow_hashref('SELECT login,full_name FROM users WHERE user_id=?', undef, $r->{user_id}) || {};
    my $display = $u->{full_name} || $u->{login} || 'Пользователь';
    $display =~ s/[\r\n]+/ /g;
    # Forum topics are opt-in. Plain chats and ordinary groups receive messages directly.
    if ($cfg->{forum_topics} && !$thread) {
        $thread = $self->_telegram_create_topic($tg, $cfg, $chat, $r, $display);
        $self->dbh->do('UPDATE tickets SET telegram_chat_id=?,telegram_thread_id=? WHERE ticket_id=?', undef, $chat, $thread, $id);
    }
    my $subject = $r->{subject} || 'Без темы';
    $subject =~ s/[\r\n]+/ /g;
    my %types = (service => 'Услуга', payment => 'Оплата', other => 'Другое');
    my %priorities = (low => 'Низкий', normal => 'Обычный', high => 'Высокий', urgent => 'Срочный');
    my $kind = $types{$r->{ticket_type} || ''} || 'Другое';
    my $priority = $priorities{$r->{priority} || ''} || 'Обычный';
    my $service_line = '';
    if ($r->{user_service_id}) {
        my $service = $self->dbh->selectrow_hashref('SELECT s.name FROM user_services us JOIN services s ON s.service_id=us.service_id WHERE us.user_service_id=? AND us.user_id=?', undef, $r->{user_service_id}, $r->{user_id});
        my $name = $service && $service->{name} ? $service->{name} : 'Название недоступно';
        $name =~ s/[\r\n]+/ /g;
        $service_line = "\n🌐 Услуга: $name (#$r->{user_service_id})";
    }
    my $is_first_message = $m->{message_id} == ($self->dbh->selectrow_array('SELECT MIN(message_id) FROM ticket_messages WHERE ticket_id=?', undef, $id) || 0);
    my $heading = $is_first_message ? 'Новое обращение' : 'Новое сообщение';
    my $text = "📩 <b>" . _telegram_html($heading) . " #$id</b>\n" .
        "👤 " . _telegram_html($display) . " · ID $r->{user_id}\n" .
        "📌 " . _telegram_html($subject) . "\n" .
        "📂 " . _telegram_html($kind) . " · ⚡ " . _telegram_html($priority) . _telegram_html($service_line) . "\n" .
        "━━━━━━━━━━━━━━\n" .
        "💬 " . _telegram_html($m->{message} || '');
    if ($handoff) {
        my $history=$self->dbh->selectall_arrayref('SELECT is_admin,message FROM ticket_messages WHERE ticket_id=? ORDER BY message_id DESC LIMIT 6',{Slice=>{}},$id);
        $text="🙋 <b>Пользователь выбрал сотрудника поддержки</b>. ИИ отключён для обращения.\n".
            "Тикет #$id · " . _telegram_html($subject) . " · Пользователь " . _telegram_html($display) . " (ID $r->{user_id})\n\n".
            join("\n\n",map {($_->{is_admin}?'🛠 Поддержка / ИИ: ':'👤 Пользователь: ')._telegram_html(substr($_->{message} || '',0,500))} reverse @$history);
    }
    $text = substr($text, 0, 4000);
    # Handoff notifications are also a new visible context in the topic. Send
    # the owner's avatar there too, so operator messages never lose identity.
    my $is_handoff_notice = $handoff || $text =~ /Пользователь выбрал сотрудника поддержки/;
    $self->_telegram_owner_avatar($tg, $chat, $thread, $id, $r->{user_id}, $display)
        if $is_first_message || $is_handoff_notice || $m->{is_admin} == 0;
    my $keyboard = { inline_keyboard => [] };
    if (defined $cfg->{admin_user_url_template} && $cfg->{admin_user_url_template} =~ m{^https://[^\s]+$} && $cfg->{admin_user_url_template} =~ /\{user_id\}/) {
        my $url = $cfg->{admin_user_url_template};
        $url =~ s/\{user_id\}/$r->{user_id}/g;
        push @{$keyboard->{inline_keyboard}}, [{ text => '👤 Открыть пользователя', url => $url }];
    }
    push @{$keyboard->{inline_keyboard}}, [{ text => '✅ Закрыть тикет', callback_data => 'ticket_close '.$id }] if $thread;
    my $response = $tg->http('sendMessage', chat_id => $chat, data => {
        chat_id => $chat, ($thread ? (message_thread_id => $thread) : ()), text => $text, parse_mode => 'HTML',
        ($keyboard ? (reply_markup => $keyboard) : ()),
    });
    my $body = eval { $response->decoded_content } || '';
    my $result = eval { decode_json($body) } || {};
    die 'Telegram notification failed (chat_id=' . $chat . ', profile=' . ($cfg->{telegram_profile} || 'telegram_bot') . '): ' . ($result->{description} || 'no response') unless $result->{ok};
    require Core::TicketTelegramMedia;
    my $media=$self->dbh->selectall_arrayref('SELECT media_id FROM ticket_message_media WHERE message_id=? ORDER BY media_id',{Slice=>{}},$m->{message_id});
    for my $attachment (@$media) {
        my ($sent)=$self->dbh->selectrow_array('SELECT 1 FROM ticket_telegram_media_sent WHERE profile=? AND chat_id=? AND message_id=? AND media_id=?',undef,$tg->profile_name,$chat,$m->{message_id},$attachment->{media_id});
        next if $sent;
        my $caption='Тикет #'.$id."\n\n".($m->{message}||'Изображение');
        # Telegram photo captions are limited; full message is already sent above.
        $caption=substr($caption,0,850)."\n…Полный текст — в сообщении выше." if length($caption)>850;
        my $photo=Core::TicketTelegramMedia->outgoing($tg,$self,$attachment->{media_id},$chat,$thread,$caption,undef);
        $self->dbh->do('INSERT IGNORE INTO ticket_telegram_media_sent(profile,chat_id,message_id,media_id,telegram_message_id) VALUES(?,?,?,?,?)',undef,$tg->profile_name,$chat,$m->{message_id},$attachment->{media_id},$photo->{message_id});
        $self->dbh->commit;
    }
    $self->dbh->do('UPDATE tickets SET telegram_error=NULL WHERE ticket_id=?', undef, $id);
}
sub telegram_close {
    my ($self, $id) = @_;
    my $r = $self->_row($id) or return;
    return unless $r->{telegram_chat_id} && $r->{telegram_thread_id};
    my $error;
    eval {
        my $response = $self->_tg->http('deleteForumTopic', chat_id => $r->{telegram_chat_id}, data => {
            chat_id => $r->{telegram_chat_id}, message_thread_id => $r->{telegram_thread_id},
        });
        my $body = eval { $response->decoded_content } || '';
        my $result = eval { decode_json($body) } || {};
        unless ($result->{ok}) {
            my $description = $result->{description} || 'no response';
            # Telegram returns TOPIC_ID_INVALID when the topic was already
            # removed manually or by a previous cleanup worker. Treat it as
            # idempotent success and forget the stale remote identifiers.
            if ($description =~ /TOPIC_ID_INVALID|message thread not found/i) {
                $self->dbh->do('UPDATE tickets SET telegram_chat_id=NULL,telegram_thread_id=NULL,telegram_error=NULL WHERE ticket_id=?', undef, $id);
                return 1;
            }
            die 'Telegram topic deletion failed: ' . $description;
        }
        $self->dbh->do('UPDATE tickets SET telegram_chat_id=NULL,telegram_thread_id=NULL,telegram_error=NULL WHERE ticket_id=?', undef, $id);
        1;
    } or $error = $@ || 'Telegram topic deletion failed';
    if ($error) {
        $self->dbh->do('UPDATE tickets SET telegram_error=? WHERE ticket_id=?', undef, substr("$error", 0, 255), $id);
        logger->error("Ticket $id: $error");
    }
}


sub _ai_reply_safe {
    my ($self,$id)=@_;
    eval { require Core::TicketAI; Core::TicketAI->enqueue($self,$id); 1 }
        or logger->error("Ticket $id: AI failed; user message remains saved");
}

1;
