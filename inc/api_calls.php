<?php
/**
 * In-app voice and video calls in one-to-one chats, over WebRTC (assets/js/calls.js).
 * The portal only passes connection details between the two browsers (signalling) and keeps each call's state. The
 * sound and picture go phone to phone, or through the relay (TURN) set under 'calls' in config.php when the two
 * networks won't allow a direct path, which is common on mobile data.
 * Signalling is polling, like the chat: the caller sends its whole offer with call_start; the person called finds the
 * call in pulse or chat_sync (or taps the phone alert) and sends its answer with call_answer; then both check call_get
 * every few seconds, which keeps the call alive here and tells each side when the other has hung up.
 * Every call leaves a line in the chat: "📞 Voice call · 2:31", "📞 Missed voice call".
 */

const CALL_RING_SECONDS = 45;    // unanswered after this long: missed
const CALL_CALLER_GONE = 20;     // a ringing call whose caller stopped checking in this long ago: the caller left
const CALL_DROP_SECONDS = 60;    // an answered call where one side hasn't checked in for this long has dropped
const CALL_SDP_MAX = 60000;

/** The call, if I am in it, or fail. */
function call_load(int $id, array $me): array
{
    $c = q('SELECT * FROM chat_calls WHERE id = ? AND (caller_id = ? OR callee_id = ?)', [$id, $me['id'], $me['id']])->fetch();
    if (!$c) {
        fail('Call not found.', 404);
    }
    foreach (['id', 'chat_id', 'caller_id', 'callee_id', 'video'] as $k) {
        $c[$k] = (int)$c[$k];
    }
    return $c;
}

/** What the browser needs: the other side's offer or answer only when it has a use for it. */
function call_shape(array $c, array $me): array
{
    $mine = $c['caller_id'] === $me['id'];
    $other = $mine ? $c['callee_id'] : $c['caller_id'];
    return [
        'id' => $c['id'], 'chat_id' => $c['chat_id'], 'video' => (bool)$c['video'], 'status' => $c['status'], 'mine' => $mine,
        'other' => ['id' => $other, 'name' => (string)q('SELECT name FROM users WHERE id = ?', [$other])->fetchColumn()],
        'answered_at' => $c['answered_at'],
        'offer' => !$mine && $c['status'] === 'ringing' ? $c['offer'] : null,
        'answer' => $mine && $c['status'] === 'active' ? $c['answer'] : null,
    ];
}

/**
 * A session description from the browser, kept exactly as sent (its line endings matter). It comes base64-encoded so
 * the web host's firewall doesn't take its addresses and fingerprints for an attack.
 */
function call_sdp($v): string
{
    $s = is_string($v) ? (string)base64_decode($v, true) : '';
    if (!str_starts_with($s, 'v=0') || strlen($s) > CALL_SDP_MAX) {
        fail('The call could not be set up. Try again.');
    }
    return $s;
}

/** The ringing or answered call this person is in, other than $except. */
function call_live_for(int $uid, int $except = 0): ?int
{
    $id = q("SELECT id FROM chat_calls WHERE status IN ('ringing','active') AND (caller_id = ? OR callee_id = ?) AND id <> ? LIMIT 1",
        [$uid, $uid, $except])->fetchColumn();
    return $id ? (int)$id : null;
}

/** Close calls nobody answered in time or the caller walked away from, and answered calls one side dropped out of. */
function call_expire(): void
{
    $rows = q("SELECT * FROM chat_calls WHERE (status = 'ringing' AND (created_at < NOW() - INTERVAL " . CALL_RING_SECONDS . ' SECOND
            OR caller_seen_at < NOW() - INTERVAL ' . CALL_CALLER_GONE . " SECOND))
        OR (status = 'active' AND (caller_seen_at < NOW() - INTERVAL " . CALL_DROP_SECONDS . ' SECOND
            OR callee_seen_at < NOW() - INTERVAL ' . CALL_DROP_SECONDS . ' SECOND))')->fetchAll();
    foreach ($rows as $c) {
        call_finish($c, $c['status'] === 'ringing' ? 'missed' : 'ended', null);
    }
}

function call_duration(int $s): string
{
    return $s >= 3600 ? sprintf('%d:%02d:%02d', intdiv($s, 3600), intdiv($s % 3600, 60), $s % 60) : sprintf('%d:%02d', intdiv($s, 60), $s % 60);
}

/**
 * End a live call as $status (ended, missed, declined, busy) and write its line in the chat. Only the first of two
 * hang-ups at the same moment does anything. A call that was never picked up stays unread for the person called, and
 * their phone alert turns from "Incoming call" into "Missed call".
 */
function call_finish(array $c, string $status, ?int $by): bool
{
    $n = q("UPDATE chat_calls SET status = ?, ended_at = NOW(), ended_by = ? WHERE id = ? AND status IN ('ringing','active')",
        [$status, $by, $c['id']])->rowCount();
    if (!$n) {
        return false;
    }
    $c = q('SELECT * FROM chat_calls WHERE id = ?', [$c['id']])->fetch();
    $kind = (int)$c['video'] ? 'video' : 'voice';
    $icon = (int)$c['video'] ? '📹' : '📞';
    $answered = $c['answered_at'] !== null;
    if ($answered) {
        $body = "$icon " . ucfirst($kind) . ' call · ' . call_duration(max(0, strtotime($c['ended_at']) - strtotime($c['answered_at'])));
    } elseif ($status === 'declined') {
        $body = "$icon Declined $kind call";
    } else {
        $body = "$icon Missed $kind call";
    }
    db()->beginTransaction();
    $prev = (int)q('SELECT last_message_id FROM chats WHERE id = ?', [$c['chat_id']])->fetchColumn();
    q('INSERT INTO chat_messages (chat_id, user_id, body, created_at) VALUES (?, ?, ?, NOW())', [$c['chat_id'], $c['caller_id'], $body]);
    $mid = (int)db()->lastInsertId();
    q('UPDATE chats SET last_message_id = ? WHERE id = ?', [$mid, $c['chat_id']]);
    // A call they picked up or turned down isn't news to the person called: if they had read the chat, they still have.
    // Picking up isn't reading, so messages they hadn't read stay unread (and unseen for the sender).
    if ($answered || $status === 'declined') {
        q('UPDATE chat_members SET last_read_id = ? WHERE chat_id = ? AND user_id = ? AND last_read_id >= ?', [$mid, $c['chat_id'], $c['callee_id'], $prev]);
    }
    db()->commit();
    if (!$answered && $status !== 'declined') {
        $from = (string)q('SELECT name FROM users WHERE id = ?', [$c['caller_id']])->fetchColumn();
        // Same tag as the ringing alert, so it replaces it. kind=chat: with the portal on screen the page shows its own pop-up.
        after_response(fn() => push_to_users([(int)$c['callee_id']], "Missed $kind call", "From $from", 'chat/' . $c['chat_id'],
            ['kind' => 'chat', 'tag' => 'call-' . $c['id']]));
    }
    return true;
}

/** A call ringing for me right now, for pulse and chat_sync: the page then rings wherever I am in the portal. */
function call_incoming(array $me): ?array
{
    call_expire();
    $c = q("SELECT k.id, k.chat_id, k.video, u.name FROM chat_calls k JOIN users u ON u.id = k.caller_id
        WHERE k.callee_id = ? AND k.status = 'ringing' ORDER BY k.id DESC LIMIT 1", [$me['id']])->fetch();
    return $c ? ['id' => (int)$c['id'], 'chat_id' => (int)$c['chat_id'], 'from' => $c['name'], 'video' => (bool)(int)$c['video']] : null;
}

/* ------------------------------------------------------------------ relay */

/**
 * Where browsers look for a path to each other: free public STUN servers, plus the relay from config.php if one is set:
 * Cloudflare (short-lived logins made for each call), coturn with a shared secret, or a fixed list from any provider.
 */
function call_ice_servers(array $me): array
{
    $c = cfg('calls', []);
    $c = is_array($c) ? $c : [];
    if (!empty($c['cloudflare_key_id']) && !empty($c['cloudflare_api_token'])) {
        $cf = call_cloudflare_ice((string)$c['cloudflare_key_id'], (string)$c['cloudflare_api_token']);
        if ($cf) {
            return $cf; // includes Cloudflare's own STUN servers
        }
    }
    $servers = [['urls' => ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302']]];
    if (!empty($c['turn_secret']) && !empty($c['turn_urls'])) {
        // coturn's use-auth-secret: the login is "expiry:who", the password its HMAC with the shared secret.
        $user = (time() + 6 * 3600) . ':' . $me['id'];
        $servers[] = ['urls' => array_values((array)$c['turn_urls']), 'username' => $user,
            'credential' => base64_encode(hash_hmac('sha1', $user, (string)$c['turn_secret'], true))];
    }
    foreach ((array)($c['ice_servers'] ?? []) as $s) {
        if (is_array($s) && !empty($s['urls'])) {
            $servers[] = $s;
        }
    }
    return $servers;
}

/** Short-lived relay logins from Cloudflare (Realtime → TURN). Null when it can't be reached, so calls still try without. */
function call_cloudflare_ice(string $keyId, string $token): ?array
{
    $ch = curl_init('https://rtc.live.cloudflare.com/v1/turn/keys/' . rawurlencode($keyId) . '/credentials/generate-ice-servers');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 6,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token, 'Content-Type: application/json'],
        CURLOPT_POSTFIELDS => json_encode(['ttl' => 6 * 3600]),
    ]);
    $res = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    $ice = is_string($res) ? (json_decode($res, true)['iceServers'] ?? null) : null;
    if ($code < 200 || $code >= 300 || !is_array($ice) || !$ice) {
        error_log("Call relay (Cloudflare) failed ($code): " . mb_substr((string)$res, 0, 200));
        return null;
    }
    return array_values($ice);
}

function call_has_relay(array $servers): bool
{
    foreach ($servers as $s) {
        foreach ((array)($s['urls'] ?? []) as $u) {
            if (preg_match('/^turns?:/i', (string)$u)) {
                return true;
            }
        }
    }
    return false;
}

/* ------------------------------------------------------------------ API */

function act_call_config(array $in, array $me): void
{
    session_write_close();
    $ice = call_ice_servers($me);
    json_out(['ok' => true, 'ice' => $ice, 'relay' => call_has_relay($ice)]);
}

/** Ring the other person in a one-to-one chat. in: chat_id, video, offer. */
function act_call_start(array $in, array $me): void
{
    $chat = chat_load((int)($in['chat_id'] ?? 0), $me);
    if ($chat['kind'] !== 'direct') {
        fail('Calls are for one-to-one chats.');
    }
    $other = q('SELECT u.id, u.name, u.active FROM chat_members m JOIN users u ON u.id = m.user_id WHERE m.chat_id = ? AND m.user_id <> ?',
        [$chat['id'], $me['id']])->fetch();
    if (!$other || !(int)$other['active']) {
        fail('This person\'s account is deactivated, so they can\'t be called.', 403);
    }
    $offer = call_sdp($in['offer'] ?? '');
    call_expire();
    if (call_live_for($me['id'])) {
        fail('You are already on a call. End it first.', 409);
    }
    $video = !empty($in['video']) ? 1 : 0;
    q("INSERT INTO chat_calls (chat_id, caller_id, callee_id, video, status, offer, caller_seen_at, created_at)
        VALUES (?, ?, ?, ?, 'ringing', ?, NOW(), NOW())", [$chat['id'], $me['id'], (int)$other['id'], $video, $offer]);
    $call = call_load((int)db()->lastInsertId(), $me);
    if (call_live_for((int)$other['id'], $call['id'])) {
        call_finish($call, 'busy', null);
        json_out(['ok' => true, 'busy' => true, 'message' => "{$other['name']} is on another call. Try again soon."]);
    }
    $kind = $video ? 'video' : 'voice';
    // kind=call: with the portal on screen the service worker hands it to the page (which rings) instead of showing an alert.
    after_response(fn() => push_to_users([(int)$other['id']], "Incoming $kind call", "{$me['name']} is calling you", 'chat/' . $chat['id'],
        ['kind' => 'call', 'tag' => 'call-' . $call['id'], 'call' => $call['id']]));
    json_out(['ok' => true, 'call' => call_shape($call, $me)]);
}

/** The call's state; checking in also keeps it alive. */
function act_call_get(array $in, array $me): void
{
    session_write_close();
    $c = call_load((int)($in['id'] ?? 0), $me);
    if (in_array($c['status'], ['ringing', 'active'], true)) {
        q('UPDATE chat_calls SET ' . ($c['caller_id'] === $me['id'] ? 'caller_seen_at' : 'callee_seen_at') . ' = NOW() WHERE id = ?', [$c['id']]);
        call_expire();
        $c = call_load($c['id'], $me);
    }
    json_out(['ok' => true, 'call' => call_shape($c, $me)]);
}

/** Pick up. in: id, answer. */
function act_call_answer(array $in, array $me): void
{
    $c = call_load((int)($in['id'] ?? 0), $me);
    if ($c['callee_id'] !== $me['id']) {
        fail('Only the person called can answer.', 403);
    }
    $answer = call_sdp($in['answer'] ?? '');
    call_expire();
    $n = q("UPDATE chat_calls SET status = 'active', answer = ?, answered_at = NOW(), callee_seen_at = NOW() WHERE id = ? AND status = 'ringing'",
        [$answer, $c['id']])->rowCount();
    if (!$n) {
        fail('This call has already ended.', 409);
    }
    json_out(['ok' => true, 'call' => call_shape(call_load($c['id'], $me), $me)]);
}

/** Hang up, cancel before it's answered, or decline. Also sent by the page as it closes. in: id. */
function act_call_end(array $in, array $me): void
{
    $c = call_load((int)($in['id'] ?? 0), $me);
    if ($c['status'] === 'ringing') {
        call_finish($c, $c['callee_id'] === $me['id'] ? 'declined' : 'missed', $me['id']);
    } elseif ($c['status'] === 'active') {
        call_finish($c, 'ended', $me['id']);
    }
    json_out(['ok' => true]);
}
