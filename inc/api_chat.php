<?php
/**
 * Real-time chat between staff.
 * Direct chats: anyone can message any active person, one chat per pair.
 * Group chats: management creates them and picks the members; the creator or an admin changes them.
 * "Real time" is short polling (chat_sync every few seconds while the chat page is open), which works on any cPanel host.
 * Phone alerts go to members who aren't looking at the chat right now.
 */

const CHAT_PAGE = 50;
const CHAT_MAX_BODY = 4000;

/** The chat and my membership row, or fail. */
function chat_load(int $id, array $me): array
{
    $c = q('SELECT c.*, m.last_read_id FROM chats c JOIN chat_members m ON m.chat_id = c.id AND m.user_id = ? WHERE c.id = ?', [$me['id'], $id])->fetch();
    if (!$c) {
        fail('Chat not found, or you are not in it.', 404);
    }
    $c['id'] = (int)$c['id'];
    $c['created_by'] = (int)$c['created_by'];
    return $c;
}

function chat_member_ids(int $chatId): array
{
    return array_map('intval', q('SELECT user_id FROM chat_members WHERE chat_id = ?', [$chatId])->fetchAll(PDO::FETCH_COLUMN));
}

function chat_can_manage(array $c, array $me): bool
{
    return $c['kind'] === 'group' && ($c['created_by'] === $me['id'] || is_admin($me));
}

/** Number of chats with messages I haven't read, for the menu badge. */
function chat_badge(array $me): int
{
    return (int)q('SELECT COUNT(*) FROM chat_members m JOIN chats c ON c.id = m.chat_id
        WHERE m.user_id = ? AND c.last_message_id > m.last_read_id
        AND EXISTS (SELECT 1 FROM chat_messages x WHERE x.chat_id = c.id AND x.id > m.last_read_id AND x.user_id <> ? AND x.deleted_at IS NULL)',
        [$me['id'], $me['id']])->fetchColumn();
}

/** What a message shows in the chat list, alerts and phone notifications: its text, or the kind of its first file. */
function chat_preview_text(string $body, ?string $file): string
{
    if ($body !== '') {
        return $body;
    }
    if (!$file) {
        return '';
    }
    [$mime, $name] = array_pad(explode('|', $file, 2), 2, '');
    return match (true) {
        str_starts_with($mime, 'image/') => '📷 Photo',
        str_starts_with($mime, 'audio/') => str_starts_with($name, 'voice-note') ? '🎤 Voice message' : '🎵 ' . $name,
        default => '📎 ' . $name,
    };
}

/** SQL for "mime|name" of a message's first file; $col is the message id column. */
function chat_first_file_sql(string $col): string
{
    return "(SELECT CONCAT(a.mime, '|', a.original_name) FROM attachments a WHERE a.owner_type = 'chatmsg' AND a.owner_id = $col ORDER BY a.id LIMIT 1)";
}

/**
 * The newest message waiting for me (from someone else), or null. The browser pops up an alert and plays a sound
 * when this changes, wherever the person is in the portal.
 */
function chat_alert(array $me): ?array
{
    $r = q('SELECT x.id, x.chat_id, x.body, u.name AS user_name, c.kind, c.name AS chat_name, ' . chat_first_file_sql('x.id') . ' AS file
        FROM chat_members m JOIN chats c ON c.id = m.chat_id
        JOIN chat_messages x ON x.chat_id = m.chat_id AND x.id > m.last_read_id AND x.user_id <> m.user_id AND x.deleted_at IS NULL
        JOIN users u ON u.id = x.user_id
        WHERE m.user_id = ? ORDER BY x.id DESC LIMIT 1', [$me['id']])->fetch();
    if (!$r) {
        return null;
    }
    return [
        'id' => (int)$r['id'], 'chat_id' => (int)$r['chat_id'], 'from' => $r['user_name'],
        'group' => $r['kind'] === 'group' ? $r['chat_name'] : null,
        'text' => mb_substr(chat_preview_text((string)$r['body'], $r['file']), 0, 140),
    ];
}

/** Messages shaped for the browser, with their files. */
function chat_shape_messages(array $rows): array
{
    $files = attachments_for('chatmsg', array_column($rows, 'id'));
    $out = [];
    foreach ($rows as $r) {
        $id = (int)$r['id'];
        $deleted = $r['deleted_at'] !== null;
        $out[] = [
            'id' => $id, 'user_id' => (int)$r['user_id'], 'user_name' => $r['user_name'],
            'body' => $deleted ? '' : $r['body'], 'deleted' => $deleted,
            'files' => $deleted ? [] : ($files[$id] ?? []), 'created_at' => $r['created_at'],
        ];
    }
    return $out;
}

function chat_messages_query(int $chatId, string $where, array $p, string $order, int $limit): array
{
    return q("SELECT x.id, x.user_id, x.body, x.deleted_at, x.created_at, u.name AS user_name
        FROM chat_messages x JOIN users u ON u.id = x.user_id WHERE x.chat_id = ? $where ORDER BY x.id $order LIMIT $limit",
        array_merge([$chatId], $p))->fetchAll();
}

/** Members with what the browser needs: name, role, online (seen in the last minute), and how far they have read. */
function chat_members_info(int $chatId): array
{
    $rows = q('SELECT u.id, u.name, u.role, u.job_title, u.active, m.last_read_id,
        (u.last_seen_at IS NOT NULL AND u.last_seen_at > NOW() - INTERVAL 45 SECOND) AS online
        FROM chat_members m JOIN users u ON u.id = m.user_id WHERE m.chat_id = ? ORDER BY u.name', [$chatId])->fetchAll();
    foreach ($rows as &$r) {
        $r['id'] = (int)$r['id'];
        $r['last_read_id'] = (int)$r['last_read_id'];
        $r['online'] = (bool)$r['online'];
        $r['active'] = (bool)$r['active'];
    }
    return $rows;
}

/** Who of these people has the portal open: the browser checks in every few seconds (act_pulse, act_chat_sync). */
function chat_online_ids(array $ids): array
{
    if (!$ids) {
        return [];
    }
    $in = implode(',', array_fill(0, count($ids), '?'));
    return array_map('intval', q("SELECT id FROM users WHERE id IN ($in) AND last_seen_at > NOW() - INTERVAL 45 SECOND", $ids)->fetchAll(PDO::FETCH_COLUMN));
}

/** Mark me as online now. */
function chat_touch_seen(array $me): void
{
    q('UPDATE users SET last_seen_at = NOW() WHERE id = ?', [$me['id']]);
}

/**
 * In a group, note the time my read pointer moved from where chat_load found it up to $upto, so Message info can say
 * when I read each message. Call it next to the UPDATE that moves chat_members.last_read_id.
 */
function chat_log_read(array $c, array $me, int $upto): void
{
    $from = (int)$c['last_read_id'];
    if ($c['kind'] !== 'group' || $upto <= $from) {
        return;
    }
    q('INSERT INTO chat_reads (chat_id, user_id, from_id, upto_id, read_at) VALUES (?, ?, ?, ?, NOW())', [$c['id'], $me['id'], $from, $upto]);
}

/* ------------------------------------------------------------------ actions */

/** My chats, newest activity first, with a preview of the last message and my unread count. */
function act_chat_list(array $in, array $me): void
{
    json_out(['ok' => true, 'items' => chat_list_rows($me), 'badge' => chat_badge($me)]);
}

function chat_list_rows(array $me): array
{
    $rows = q("SELECT c.id, c.kind, c.name, c.created_by, c.last_message_id, c.created_at, m.last_read_id,
        lm.body AS last_body, lm.deleted_at AS last_deleted, lm.created_at AS last_at, lm.user_id AS last_user_id, lu.name AS last_user_name,
        (SELECT COUNT(*) FROM chat_messages x WHERE x.chat_id = c.id AND x.id > m.last_read_id AND x.user_id <> ? AND x.deleted_at IS NULL) AS unread,
        " . chat_first_file_sql('lm.id') . " AS last_file
        FROM chat_members m JOIN chats c ON c.id = m.chat_id
        LEFT JOIN chat_messages lm ON lm.id = c.last_message_id LEFT JOIN users lu ON lu.id = lm.user_id
        WHERE m.user_id = ? AND (c.kind = 'group' OR c.last_message_id > 0)
        ORDER BY COALESCE(lm.created_at, c.created_at) DESC LIMIT 300", [$me['id'], $me['id']])->fetchAll();
    // For a direct chat, show the other person.
    $ids = array_column(array_filter($rows, fn($r) => $r['kind'] === 'direct'), 'id');
    $others = [];
    if ($ids) {
        $inq = implode(',', array_fill(0, count($ids), '?'));
        foreach (q("SELECT m.chat_id, u.id, u.name, u.role, u.active FROM chat_members m JOIN users u ON u.id = m.user_id
            WHERE m.chat_id IN ($inq) AND m.user_id <> ?", array_merge($ids, [$me['id']]))->fetchAll() as $o) {
            $others[(int)$o['chat_id']] = $o;
        }
    }
    $online = chat_online_ids(array_map(fn($o) => (int)$o['id'], array_values($others)));
    $counts = [];
    foreach (q('SELECT chat_id, COUNT(*) n FROM chat_members WHERE chat_id IN (SELECT chat_id FROM chat_members WHERE user_id = ?) GROUP BY chat_id', [$me['id']])->fetchAll() as $c) {
        $counts[(int)$c['chat_id']] = (int)$c['n'];
    }
    $out = [];
    foreach ($rows as $r) {
        $id = (int)$r['id'];
        $o = $others[$id] ?? null;
        $preview = $r['last_deleted'] !== null ? 'Message deleted' : chat_preview_text((string)$r['last_body'], $r['last_file']);
        $out[] = [
            'id' => $id, 'kind' => $r['kind'],
            'title' => $r['kind'] === 'direct' ? ($o['name'] ?? 'Former member') : $r['name'],
            'other_id' => $o ? (int)$o['id'] : null, 'other_role' => $o['role'] ?? null, 'other_active' => $o ? (bool)$o['active'] : false,
            'online' => $o && in_array((int)$o['id'], $online, true),
            'members' => $counts[$id] ?? 0,
            'preview' => mb_substr($preview, 0, 120), 'last_mine' => (int)$r['last_user_id'] === $me['id'],
            'last_user_name' => $r['last_user_name'], 'last_at' => $r['last_at'] ?? $r['created_at'],
            'last_message_id' => (int)$r['last_message_id'], 'unread' => (int)$r['unread'],
        ];
    }
    return $out;
}

/** People I can start a chat with. */
function act_chat_people(array $in, array $me): void
{
    $rows = q("SELECT id, name, role, job_title, location FROM users WHERE active = 1 AND id <> ? ORDER BY name", [$me['id']])->fetchAll();
    $online = chat_online_ids(array_map('intval', array_column($rows, 'id')));
    foreach ($rows as &$r) {
        $r['id'] = (int)$r['id'];
        $r['online'] = in_array($r['id'], $online, true);
    }
    unset($r);
    json_out(['ok' => true, 'items' => $rows, 'can_group' => is_management($me)]);
}

/** Open (or create) the one direct chat between me and someone else. */
function act_chat_direct(array $in, array $me): void
{
    $other = (int)($in['user_id'] ?? 0);
    if ($other === $me['id'] || !q('SELECT 1 FROM users WHERE id = ? AND active = 1', [$other])->fetchColumn()) {
        fail('Pick someone to chat with.');
    }
    $key = min($me['id'], $other) . '-' . max($me['id'], $other);
    $id = (int)q('SELECT id FROM chats WHERE direct_key = ?', [$key])->fetchColumn();
    if (!$id) {
        db()->beginTransaction();
        try {
            q("INSERT INTO chats (kind, name, direct_key, created_by, created_at) VALUES ('direct', '', ?, ?, NOW())", [$key, $me['id']]);
            $id = (int)db()->lastInsertId();
            q('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, NOW()), (?, ?, NOW())', [$id, $me['id'], $id, $other]);
            db()->commit();
        } catch (PDOException $e) {
            db()->rollBack();
            // Both people opened the chat at the same moment: use the one that won.
            $id = (int)q('SELECT id FROM chats WHERE direct_key = ?', [$key])->fetchColumn();
            if (!$id) {
                throw $e;
            }
        }
    }
    json_out(['ok' => true, 'id' => $id]);
}

function chat_clean_member_ids(array $raw, array $me): array
{
    $want = array_values(array_unique(array_filter(array_map('intval', $raw))));
    $want = array_values(array_diff($want, [$me['id']]));
    if (!$want) {
        return [];
    }
    $qs = implode(',', array_fill(0, count($want), '?'));
    return array_map('intval', q("SELECT id FROM users WHERE active = 1 AND id IN ($qs)", $want)->fetchAll(PDO::FETCH_COLUMN));
}

function act_chat_group_create(array $in, array $me): void
{
    require_management();
    $name = str_in($in['name'] ?? '', 120);
    $ids = chat_clean_member_ids((array)($in['user_ids'] ?? []), $me);
    $errors = [];
    if ($name === '') {
        $errors['name'] = 'Give the group a name.';
    }
    if (!$ids) {
        $errors['user_ids'] = 'Pick at least one person.';
    }
    if ($errors) {
        json_out(['ok' => false, 'error' => 'Check the highlighted fields.', 'fields' => $errors], 422);
    }
    db()->beginTransaction();
    q("INSERT INTO chats (kind, name, created_by, created_at) VALUES ('group', ?, ?, NOW())", [$name, $me['id']]);
    $id = (int)db()->lastInsertId();
    $ins = db()->prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, NOW())');
    foreach (array_merge([$me['id']], $ids) as $uid) {
        $ins->execute([$id, $uid]);
    }
    audit('chat_group_create', 'chat', $id, ['name' => $name, 'members' => count($ids) + 1]);
    db()->commit();
    notify($ids, 'chat', "{$me['name']} added you to the group \"$name\"", '', 'chat/' . $id, false);
    json_out(['ok' => true, 'id' => $id]);
}

/** Rename a group, add people or remove them. The creator or an admin only. */
function act_chat_group_update(array $in, array $me): void
{
    $c = chat_load((int)($in['id'] ?? 0), $me);
    if (!chat_can_manage($c, $me)) {
        fail('Only the person who made this group, or an admin, can change it.', 403);
    }
    $name = str_in($in['name'] ?? $c['name'], 120);
    if ($name === '') {
        fail('Give the group a name.');
    }
    $current = chat_member_ids($c['id']);
    $add = array_values(array_diff(chat_clean_member_ids((array)($in['add'] ?? []), $me), $current));
    $remove = array_values(array_intersect(array_diff(array_map('intval', (array)($in['remove'] ?? [])), [$me['id'], $c['created_by']]), $current));
    q('UPDATE chats SET name = ? WHERE id = ?', [$name, $c['id']]);
    $ins = db()->prepare('INSERT INTO chat_members (chat_id, user_id, last_read_id, joined_at) VALUES (?, ?, ?, NOW())');
    foreach ($add as $uid) {
        $ins->execute([$c['id'], $uid, 0]);
    }
    foreach ($remove as $uid) {
        q('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?', [$c['id'], $uid]);
    }
    audit('chat_group_update', 'chat', $c['id'], ['name' => $name, 'added' => $add, 'removed' => $remove]);
    if ($add) {
        notify($add, 'chat', "{$me['name']} added you to the group \"$name\"", '', 'chat/' . $c['id'], false);
    }
    json_out(['ok' => true]);
}

function act_chat_leave(array $in, array $me): void
{
    $c = chat_load((int)($in['id'] ?? 0), $me);
    if ($c['kind'] !== 'group') {
        fail('You can only leave group chats.');
    }
    if ($c['created_by'] === $me['id']) {
        fail('You made this group, so you can\'t leave it. Remove the others instead, or ask an admin.');
    }
    q('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?', [$c['id'], $me['id']]);
    json_out(['ok' => true]);
}

/** Open a chat: its details, members and the latest page of messages (or an older page with before=). Marks it read. */
function act_chat_get(array $in, array $me): void
{
    $c = chat_load((int)($in['id'] ?? 0), $me);
    $before = (int)($in['before'] ?? 0);
    $rows = $before
        ? chat_messages_query($c['id'], 'AND x.id < ?', [$before], 'DESC', CHAT_PAGE)
        : chat_messages_query($c['id'], '', [], 'DESC', CHAT_PAGE);
    $rows = array_reverse($rows);
    $members = chat_members_info($c['id']);
    if (!$before) {
        q('UPDATE chat_members SET last_read_id = GREATEST(last_read_id, ?), seen_at = NOW() WHERE chat_id = ? AND user_id = ?',
            [(int)$c['last_message_id'], $c['id'], $me['id']]);
        chat_log_read($c, $me, (int)$c['last_message_id']);
    }
    $other = $c['kind'] === 'direct' ? current(array_filter($members, fn($m) => $m['id'] !== $me['id'])) ?: null : null;
    // Management can ring the other person from the chat: their number, as on the People page (not shown to other staff).
    if ($other && is_management($me)) {
        $other['phone'] = (string)q('SELECT phone FROM users WHERE id = ?', [$other['id']])->fetchColumn();
    }
    json_out(['ok' => true, 'chat' => [
        'id' => $c['id'], 'kind' => $c['kind'],
        'title' => $c['kind'] === 'direct' ? ($other['name'] ?? 'Former member') : $c['name'],
        'other' => $other, 'created_by' => $c['created_by'], 'can_manage' => chat_can_manage($c, $me),
        'can_send' => $c['kind'] === 'group' || ($other && $other['active']),
    ], 'members' => $members, 'messages' => chat_shape_messages($rows), 'more' => count($rows) === CHAT_PAGE]);
}

function act_chat_send(array $in, array $me): void
{
    $c = chat_load((int)($in['id'] ?? 0), $me);
    $body = str_in($in['body'] ?? '', CHAT_MAX_BODY);
    $hasFiles = (bool)uploaded_files('files');
    if ($body === '' && !$hasFiles) {
        fail('Write a message.');
    }
    $members = chat_members_info($c['id']);
    if ($c['kind'] === 'direct') {
        foreach ($members as $m) {
            if ($m['id'] !== $me['id'] && !$m['active']) {
                fail('This person\'s account is deactivated, so they can\'t get messages.', 403);
            }
        }
    }
    if ($hasFiles && ($err = check_uploads('files', 0, CHAT_TYPES))) {
        fail($err);
    }
    db()->beginTransaction();
    q('INSERT INTO chat_messages (chat_id, user_id, body, created_at) VALUES (?, ?, ?, NOW())', [$c['id'], $me['id'], $body]);
    $id = (int)db()->lastInsertId();
    if ($hasFiles) {
        save_uploads('chatmsg', $id, $me['id'], 'files', CHAT_TYPES);
    }
    q('UPDATE chats SET last_message_id = ? WHERE id = ?', [$id, $c['id']]);
    q('UPDATE chat_members SET last_read_id = ?, seen_at = NOW(), typing_at = NULL WHERE chat_id = ? AND user_id = ?', [$id, $c['id'], $me['id']]);
    chat_log_read($c, $me, $id);
    db()->commit();
    // Phone alert for members who don't have this chat open right now (the tag replaces their previous alert from it).
    $away = array_map('intval', q('SELECT user_id FROM chat_members WHERE chat_id = ? AND user_id <> ?
        AND (seen_at IS NULL OR seen_at < NOW() - INTERVAL 15 SECOND)', [$c['id'], $me['id']])->fetchAll(PDO::FETCH_COLUMN));
    if ($away) {
        $title = $c['kind'] === 'group' ? "{$me['name']} in {$c['name']}" : $me['name'];
        $file = $hasFiles ? q('SELECT ' . chat_first_file_sql('?'), [$id])->fetchColumn() : null;
        $preview = mb_substr(chat_preview_text($body, $file ?: null), 0, 200);
        // kind=chat lets the service worker skip the phone alert when the portal is open on screen (the page pops up its own).
        after_response(fn() => push_to_users($away, $title, $preview, 'chat/' . $c['id'], ['kind' => 'chat']));
    }
    $row = chat_messages_query($c['id'], 'AND x.id = ?', [$id], 'ASC', 1);
    json_out(['ok' => true, 'message' => chat_shape_messages($row)[0]]);
}

/** Delete my own message (an admin can delete anyone's). Its files go too. */
function act_chat_message_delete(array $in, array $me): void
{
    $m = q('SELECT * FROM chat_messages WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
    if (!$m || $m['deleted_at'] !== null) {
        fail('Message not found.', 404);
    }
    chat_load((int)$m['chat_id'], $me);
    if ((int)$m['user_id'] !== $me['id'] && !is_admin($me)) {
        fail('You can only delete your own messages.', 403);
    }
    q("UPDATE chat_messages SET deleted_at = NOW(), body = '' WHERE id = ?", [$m['id']]);
    delete_attachments_of('chatmsg', (int)$m['id']);
    audit('chat_message_delete', 'chat', (int)$m['chat_id'], ['message' => (int)$m['id']]);
    json_out(['ok' => true]);
}

/**
 * Message info for a group message: who has read it and when, and who hasn't yet.
 * Open to the person who sent it, and to management, who can follow up on any group message.
 * read_at is null for someone who read it before read times were kept (v38).
 */
function act_chat_message_reads(array $in, array $me): void
{
    $m = q('SELECT x.id, x.chat_id, x.user_id, x.body, x.deleted_at, x.created_at, u.name AS user_name, ' . chat_first_file_sql('x.id') . ' AS file
        FROM chat_messages x JOIN users u ON u.id = x.user_id WHERE x.id = ?', [(int)($in['id'] ?? 0)])->fetch();
    if (!$m) {
        fail('Message not found.', 404);
    }
    $c = chat_load((int)$m['chat_id'], $me);
    if ($c['kind'] !== 'group') {
        fail('Read details are kept for group messages.');
    }
    $id = (int)$m['id'];
    $sender = (int)$m['user_id'];
    if ($sender !== $me['id'] && !is_management($me)) {
        fail('Only the person who sent this message, or management, can see who has read it.', 403);
    }
    // The first time each person's read pointer moved past this message.
    $at = [];
    foreach (q('SELECT r.user_id, MIN(r.read_at) AS read_at, u.name, u.role, u.job_title FROM chat_reads r JOIN users u ON u.id = r.user_id
        WHERE r.chat_id = ? AND r.from_id < ? AND r.upto_id >= ? AND r.user_id <> ? GROUP BY r.user_id, u.name, u.role, u.job_title',
        [$c['id'], $id, $id, $sender])->fetchAll() as $r) {
        $at[(int)$r['user_id']] = $r;
    }
    $read = [];
    $unread = [];
    foreach (chat_members_info($c['id']) as $u) {
        if ($u['id'] === $sender) {
            continue;
        }
        $row = ['id' => $u['id'], 'name' => $u['name'], 'role' => $u['role'], 'job_title' => $u['job_title'], 'online' => $u['online'], 'member' => true];
        if ($u['last_read_id'] >= $id || isset($at[$u['id']])) {
            $read[] = $row + ['read_at' => $at[$u['id']]['read_at'] ?? null];
        } else {
            $unread[] = $row;
        }
        unset($at[$u['id']]);
    }
    // People who read it and have since left the group.
    foreach ($at as $uid => $r) {
        $read[] = ['id' => $uid, 'name' => $r['name'], 'role' => $r['role'], 'job_title' => $r['job_title'], 'online' => false, 'member' => false, 'read_at' => $r['read_at']];
    }
    // Earliest reader first; reads with no recorded time last.
    usort($read, fn($a, $b) => [$a['read_at'] === null, $a['read_at']] <=> [$b['read_at'] === null, $b['read_at']]);
    $deleted = $m['deleted_at'] !== null;
    json_out(['ok' => true, 'message' => [
        'id' => $id, 'user_id' => $sender, 'user_name' => $m['user_name'], 'created_at' => $m['created_at'], 'deleted' => $deleted,
        'preview' => $deleted ? '' : mb_substr(chat_preview_text((string)$m['body'], $m['file']), 0, 600),
    ], 'read' => $read, 'unread' => $unread]);
}

/**
 * Read log, for management: one person's group messages and when they read each, newest first.
 * Covers the groups the viewer is in (all of them, or one with chat_id). A group the person has left counts up to the
 * last message they read there. Deleted messages and the person's own messages are left out.
 * in: user_id, chat_id (optional), show ('unread' for only what they haven't read), before (message id, for older ones),
 * lists (1 to also get the people and groups to pick from).
 * read_at is null for a message read before read times were kept (v38), or not read yet (read false).
 */
function act_chat_read_log(array $in, array $me): void
{
    if (!is_management($me)) {
        fail('Only management can see the read log.', 403);
    }
    $out = ['ok' => true];
    if (!empty($in['lists'])) {
        // Everyone in a group with me, and my groups.
        $out['people'] = q("SELECT DISTINCT u.id, u.name, u.role, u.job_title, u.active FROM chat_members mine
            JOIN chats c ON c.id = mine.chat_id AND c.kind = 'group' JOIN chat_members m ON m.chat_id = c.id AND m.user_id <> mine.user_id
            JOIN users u ON u.id = m.user_id WHERE mine.user_id = ? ORDER BY u.name", [$me['id']])->fetchAll();
        foreach ($out['people'] as &$p) {
            $p['id'] = (int)$p['id'];
            $p['active'] = (bool)$p['active'];
        }
        unset($p);
        $out['groups'] = q("SELECT c.id, c.name FROM chat_members mine JOIN chats c ON c.id = mine.chat_id AND c.kind = 'group'
            WHERE mine.user_id = ? ORDER BY c.name", [$me['id']])->fetchAll();
        foreach ($out['groups'] as &$g) {
            $g['id'] = (int)$g['id'];
        }
        unset($g);
    }
    $uid = (int)($in['user_id'] ?? 0);
    if (!$uid) {
        json_out($out);
    }
    $u = q('SELECT id, name, role, job_title, active, (last_seen_at IS NOT NULL AND last_seen_at > NOW() - INTERVAL 45 SECOND) AS online
        FROM users WHERE id = ?', [$uid])->fetch();
    if (!$u) {
        fail('Person not found.', 404);
    }
    $chatId = (int)($in['chat_id'] ?? 0);
    if ($chatId && chat_load($chatId, $me)['kind'] !== 'group') {
        fail('The read log covers group chats.');
    }
    // Group messages from others that the person was there to read: in a group they're in, or one they read in before leaving.
    $from = "FROM chat_messages x
        JOIN chats c ON c.id = x.chat_id AND c.kind = 'group'
        JOIN chat_members mine ON mine.chat_id = x.chat_id AND mine.user_id = ?
        LEFT JOIN chat_members m ON m.chat_id = x.chat_id AND m.user_id = ?";
    $where = "WHERE x.user_id <> ? AND x.deleted_at IS NULL
        AND (m.user_id IS NOT NULL OR x.id <= (SELECT MAX(r2.upto_id) FROM chat_reads r2 WHERE r2.chat_id = x.chat_id AND r2.user_id = ?))";
    $p = [$me['id'], $uid, $uid, $uid];
    if ($chatId) {
        $where .= ' AND x.chat_id = ?';
        $p[] = $chatId;
    }
    // Read: my read pointer is past it (it only moves forward), or a logged read covers it (also after leaving or rejoining).
    $readSql = "((m.last_read_id IS NOT NULL AND x.id <= m.last_read_id)
        OR EXISTS (SELECT 1 FROM chat_reads r3 WHERE r3.chat_id = x.chat_id AND r3.user_id = ? AND r3.from_id < x.id AND r3.upto_id >= x.id))";
    $s = q("SELECT COUNT(*) AS total, COALESCE(SUM($readSql), 0) AS n_read $from $where", array_merge([$uid], $p))->fetch();
    $last = q('SELECT MAX(r.read_at) FROM chat_reads r JOIN chat_members mine ON mine.chat_id = r.chat_id AND mine.user_id = ?
        WHERE r.user_id = ?' . ($chatId ? ' AND r.chat_id = ?' : ''), array_merge([$me['id'], $uid], $chatId ? [$chatId] : []))->fetchColumn();
    $out['person'] = ['id' => (int)$u['id'], 'name' => $u['name'], 'role' => $u['role'], 'job_title' => $u['job_title'],
        'active' => (bool)$u['active'], 'online' => (bool)$u['online']];
    $out['summary'] = ['total' => (int)$s['total'], 'read' => (int)$s['n_read'], 'unread' => (int)$s['total'] - (int)$s['n_read'],
        'last_read_at' => $last ?: null];

    $page = $where;
    $pp = $p;
    if (($in['show'] ?? '') === 'unread') {
        $page .= " AND NOT $readSql";
        $pp[] = $uid;
    }
    if ($before = (int)($in['before'] ?? 0)) {
        $page .= ' AND x.id < ?';
        $pp[] = $before;
    }
    $rows = q("SELECT x.id, x.chat_id, x.user_id, x.body, x.created_at, c.name AS chat_name, su.name AS user_name,
        $readSql AS is_read,
        (SELECT MIN(r.read_at) FROM chat_reads r WHERE r.chat_id = x.chat_id AND r.user_id = ? AND r.from_id < x.id AND r.upto_id >= x.id) AS read_at,
        " . chat_first_file_sql('x.id') . " AS file
        $from JOIN users su ON su.id = x.user_id $page ORDER BY x.id DESC LIMIT " . (CHAT_PAGE + 1),
        array_merge([$uid, $uid], $pp))->fetchAll();
    $out['more'] = count($rows) > CHAT_PAGE;
    $out['items'] = array_map(fn($r) => [
        'id' => (int)$r['id'], 'chat_id' => (int)$r['chat_id'], 'chat_name' => $r['chat_name'],
        'user_id' => (int)$r['user_id'], 'user_name' => $r['user_name'], 'created_at' => $r['created_at'],
        'preview' => mb_substr(chat_preview_text((string)$r['body'], $r['file']), 0, 300),
        'read' => (bool)$r['is_read'], 'read_at' => $r['read_at'],
    ], array_slice($rows, 0, CHAT_PAGE));
    json_out($out);
}

/**
 * The live loop, called every few seconds while the chat page is open.
 * in: id (open chat, optional), after (last message id the browser has), typing (1 while I'm typing), list (my newest known activity id).
 * out: new messages, ids deleted since, who's typing, how far others have read, my chat list when something changed,
 * and the newest unread message (alert) for the pop-up.
 */
function act_chat_sync(array $in, array $me): void
{
    // Release the session lock so a slow sync never holds up the user's other requests.
    session_write_close();
    chat_touch_seen($me);
    $out = ['ok' => true];
    $id = (int)($in['id'] ?? 0);
    if ($id) {
        $c = chat_load($id, $me);
        $after = (int)($in['after'] ?? 0);
        $rows = chat_messages_query($c['id'], 'AND x.id > ?', [$after], 'ASC', 200);
        $out['messages'] = chat_shape_messages($rows);
        // Messages deleted from what the browser is showing (the last page or so).
        $out['deleted'] = array_map('intval', q('SELECT id FROM chat_messages WHERE chat_id = ? AND deleted_at IS NOT NULL
            AND deleted_at > NOW() - INTERVAL 2 MINUTE', [$c['id']])->fetchAll(PDO::FETCH_COLUMN));
        q('UPDATE chat_members SET last_read_id = GREATEST(last_read_id, ?), seen_at = NOW(), typing_at = ? WHERE chat_id = ? AND user_id = ?',
            [(int)$c['last_message_id'], !empty($in['typing']) ? date('Y-m-d H:i:s') : null, $c['id'], $me['id']]);
        chat_log_read($c, $me, (int)$c['last_message_id']);
        $out['typing'] = q('SELECT u.name FROM chat_members m JOIN users u ON u.id = m.user_id WHERE m.chat_id = ? AND m.user_id <> ?
            AND m.typing_at > NOW() - INTERVAL 6 SECOND ORDER BY u.name', [$c['id'], $me['id']])->fetchAll(PDO::FETCH_COLUMN);
        $out['reads'] = [];
        $out['online'] = [];
        foreach (chat_members_info($c['id']) as $m) {
            $out['reads'][$m['id']] = $m['last_read_id'];
            if ($m['online']) {
                $out['online'][] = $m['id'];
            }
        }
    }
    // The list only when there's newer activity than the browser knows about (or it asks for it).
    $newest = (int)q('SELECT COALESCE(MAX(c.last_message_id), 0) + COUNT(*) FROM chat_members m JOIN chats c ON c.id = m.chat_id WHERE m.user_id = ?', [$me['id']])->fetchColumn();
    $out['version'] = $newest;
    if ((int)($in['version'] ?? -1) !== $newest || !empty($in['list'])) {
        $out['items'] = chat_list_rows($me);
    }
    $out['badge'] = chat_badge($me);
    $out['alert'] = $out['badge'] ? chat_alert($me) : null;
    $out['call'] = call_incoming($me); // rings sooner on the chat page than waiting for pulse
    json_out($out);
}
