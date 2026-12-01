<?php
/**
 * The edit lock. Staff can change or delete what they enter for a while (Settings → Edit lock, 2 hours unless
 * changed). After that only an admin can, unless the staff member asks and an admin agrees: approving an edit reopens
 * the record to them for a set time (24 hours unless changed), and approving a delete removes it there and then. A record a reviewer has sent back for fixing (a queried expense, a
 * returned lesson plan or class) stays open to its owner, because the reviewer asked for the change.
 *
 * Each save or delete action calls require_unlocked() before it changes anything, and each record's page gets
 * edit_lock_info() so it can show "Ask to edit" instead of Edit.
 */

/** Defaults until an admin changes them under Settings → Edit lock. */
const EDIT_LOCK_MINUTES = 120;
const EDIT_REOPEN_HOURS = 24;
const EDIT_LOCK_TYPES = [
    'report'       => 'daily report',
    'expense'      => 'expense',
    'overtime'     => 'overtime report',
    'job'          => 'job request',
    'lesson_plan'  => 'lesson plan',
    'lesson_class' => 'class log',
    'takeover'     => 'stock takeover',
];
/** Records staff can delete themselves before the lock, so they can also ask to delete them later. */
const EDIT_DELETABLE = ['expense'];

/** Minutes staff can change or delete what they enter (Settings → Edit lock): 15 minutes to a week. */
function edit_lock_minutes(): int
{
    $s = setting('edit_lock');
    return max(15, min(10080, (int)(is_array($s) && isset($s['minutes']) ? $s['minutes'] : EDIT_LOCK_MINUTES)));
}

/** Hours an approved edit request reopens a record for (Settings → Edit lock): 1 to 168. */
function edit_reopen_hours(): int
{
    $s = setting('edit_lock');
    return max(1, min(168, (int)(is_array($s) && isset($s['reopen_hours']) ? $s['reopen_hours'] : EDIT_REOPEN_HOURS)));
}

/** The lock time in words: "2 hours", "30 minutes", "1 hour 30 minutes". */
function edit_lock_label(): string
{
    $min = edit_lock_minutes();
    $h = intdiv($min, 60);
    $m = $min % 60;
    return trim(($h ? $h . ' hour' . ($h === 1 ? '' : 's') : '') . ' ' . ($m ? $m . ' minute' . ($m === 1 ? '' : 's') : ''));
}

/**
 * The record a lock is about: its owner, when it was entered, its status, a readable label and the page it opens on
 * (link for its owner, admin_link for an admin). Null when it no longer exists.
 */
function edit_record(string $type, int $id): ?array
{
    $r = match ($type) {
        'report' => q('SELECT user_id, created_at AS entered, report_date, location FROM reports WHERE id = ?', [$id])->fetch(),
        'expense' => q("SELECT user_id, created_at AS entered, status, category, amount, txn_date FROM wallet_txns WHERE id = ? AND kind = 'debit'", [$id])->fetch(),
        'overtime' => q('SELECT user_id, submitted_at AS entered, status, work_date FROM overtime_claims WHERE id = ?', [$id])->fetch(),
        'job' => q('SELECT created_by AS user_id, created_at AS entered, status, title FROM jobs WHERE id = ?', [$id])->fetch(),
        'lesson_plan' => q('SELECT user_id, submitted_at AS entered, status, topic FROM lesson_plans WHERE id = ?', [$id])->fetch(),
        'lesson_class' => q('SELECT user_id, created_at AS entered, status, plan_id, class_name, session_date FROM lesson_sessions WHERE id = ?', [$id])->fetch(),
        'takeover' => q('SELECT user_id, created_at AS entered, client_id, school, takeover_date FROM stock_takeovers WHERE id = ?', [$id])->fetch(),
        default => false,
    };
    if (!$r) {
        return null;
    }
    $day = fn(?string $d) => $d ? date('D j M Y', strtotime($d)) : '';
    [$label, $link, $adminLink] = match ($type) {
        'report' => ['Daily report · ' . $day($r['report_date']) . ($r['location'] !== '' ? ' · ' . $r['location'] : ''), "reports/$id", "reports/$id"],
        'expense' => ['Expense · ' . $r['category'] . ' · ' . money_fmt((float)$r['amount']) . ' · ' . $day($r['txn_date']), "txn/$id", "txn/$id"],
        'overtime' => ['Overtime report · ' . $day($r['work_date']), 'my-overtime', "overtime/$id"],
        'job' => ['Job request · ' . job_ref($id) . ' ' . $r['title'], "jobs/$id", "jobs/$id"],
        'lesson_plan' => ['Lesson plan · ' . $r['topic'], "lessons/plan/$id", "lessons/plan/$id"],
        'lesson_class' => ['Class log · ' . $r['class_name'] . ' · ' . $day($r['session_date']), 'lessons/plan/' . $r['plan_id'], 'lessons/plan/' . $r['plan_id']],
        'takeover' => ['Stock takeover · ' . $r['school'] . ' · ' . $day($r['takeover_date']), $r['client_id'] ? 'stock/' . $r['client_id'] : 'stock', $r['client_id'] ? 'stock/' . $r['client_id'] : 'stock'],
    };
    return [
        'type' => $type, 'id' => $id, 'user_id' => (int)$r['user_id'], 'entered' => $r['entered'], 'status' => (string)($r['status'] ?? ''),
        'work_date' => $r['work_date'] ?? null, 'label' => mb_substr($label, 0, 255), 'link' => $link, 'admin_link' => $adminLink,
    ];
}

/** "an expense", "a daily report". */
function edit_a(string $what): string
{
    return (preg_match('/^[aeiou]/i', $what) ? 'an ' : 'a ') . $what;
}

/** A reviewer sent it back for fixing, so its owner may change it however old it is. */
function edit_sent_back(array $rec): bool
{
    return match ($rec['type']) {
        'expense' => $rec['status'] === 'queried',
        'lesson_plan' => in_array($rec['status'], ['returned', 'assigned'], true), // 'assigned': posted by an admin, not yet prepared
        'lesson_class' => $rec['status'] === 'returned',
        default => false,
    };
}

/** Why staff can't change this record at all, whatever its age (it has been decided or accepted), or null. */
function edit_closed(array $rec): ?string
{
    return match ($rec['type']) {
        'expense' => in_array($rec['status'], ['posted', 'queried'], true) ? null : 'This expense has been reviewed, so it can’t be changed.',
        'overtime' => $rec['status'] !== 'submitted' ? 'This overtime has been decided, so its report can’t be changed.'
            : (month_locked(substr((string)$rec['work_date'], 0, 7), $rec['user_id']) ? 'Payroll for this month is closed, so this report can’t be changed.' : null),
        'job' => $rec['status'] === 'requested' ? null : 'This job has been accepted, so only management can change it.',
        'lesson_plan' => $rec['status'] === 'approved' ? 'This plan has been approved, so it can’t be changed.' : null,
        'lesson_class' => $rec['status'] === 'approved' ? 'This class has been approved, so it can’t be changed.' : null,
        default => null,
    };
}

/** When an admin's approval keeps this record open to its owner until, or null. */
function edit_reopened_until(string $type, int $id, int $uid): ?string
{
    $until = q("SELECT MAX(open_until) FROM edit_requests WHERE record_type = ? AND record_id = ? AND user_id = ? AND action = 'edit'
        AND status = 'approved' AND open_until > NOW()", [$type, $id, $uid])->fetchColumn();
    return $until ?: null;
}

/**
 * Whether $me can no longer change ($action 'edit') or delete this record themselves: it was entered more than two
 * hours ago and no admin has reopened it to them. Admins are never locked out. An approved edit doesn't allow a
 * delete; an approved delete is carried out by the admin's approval.
 */
function edit_locked(array $rec, array $me, string $action = 'edit'): bool
{
    if (is_admin($me) || !$rec['entered'] || strtotime($rec['entered']) > time() - edit_lock_minutes() * 60) {
        return false;
    }
    if ($action === 'delete') {
        return true;
    }
    return !edit_sent_back($rec) && !edit_reopened_until($rec['type'], $rec['id'], (int)$me['id']);
}

/** $uid's latest request about this record, or null. */
function edit_request_latest(string $type, int $id, int $uid): ?array
{
    $r = q('SELECT id, action, reason, status, decision_note, open_until, created_at, decided_at FROM edit_requests
        WHERE record_type = ? AND record_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1', [$type, $id, $uid])->fetch();
    return $r ? ['id' => (int)$r['id']] + $r : null;
}

/**
 * The lock state a record's page shows: locked (and whether delete is), until when its owner can still change it
 * (lock_at), until when an admin has reopened it (open_until), whether they can ask an admin now, and their latest request.
 */
function edit_lock_info(array $rec, array $me): array
{
    $admin = is_admin($me);
    $mine = $rec['user_id'] === (int)$me['id'];
    $locked = edit_locked($rec, $me);
    $request = $mine ? edit_request_latest($rec['type'], $rec['id'], $rec['user_id']) : null;
    $lockAt = $rec['entered'] ? date('Y-m-d H:i:s', strtotime($rec['entered']) + edit_lock_minutes() * 60) : null;
    $closed = edit_closed($rec);
    $deleteLocked = edit_locked($rec, $me, 'delete');
    return [
        'type' => $rec['type'], 'id' => $rec['id'],
        'locked' => $locked,
        'delete_locked' => $deleteLocked,
        'can_request_delete' => $deleteLocked && $mine && !$closed && in_array($rec['type'], EDIT_DELETABLE, true) && ($request['status'] ?? '') !== 'pending',
        'lock_at' => !$admin && $mine && !$locked && !$closed && $lockAt && strtotime($lockAt) > time() && !edit_sent_back($rec) ? $lockAt : null,
        'open_until' => !$admin && $mine && !$locked && !$closed ? edit_reopened_until($rec['type'], $rec['id'], $rec['user_id']) : null,
        'can_request' => $locked && $mine && !$closed && ($request['status'] ?? '') !== 'pending',
        'request' => $request,
    ];
}

/** edit_lock_info() for a record by type and id, or null when it doesn't exist. */
function edit_lock_for(string $type, int $id, array $me): ?array
{
    $rec = edit_record($type, $id);
    return $rec ? edit_lock_info($rec, $me) : null;
}

/**
 * Stop here when $me can no longer change (or delete) this record themselves. The answer (HTTP 423) carries the lock
 * state, so the page can offer to ask an admin.
 */
function require_unlocked(string $type, int $id, array $me, string $action = 'edit'): void
{
    $rec = edit_record($type, $id);
    if (!$rec || !edit_locked($rec, $me, $action)) {
        return;
    }
    $what = EDIT_LOCK_TYPES[$type];
    $verb = $action === 'delete' ? 'deleted' : 'changed';
    $info = edit_lock_info($rec, $me);
    $pending = ($info['request']['status'] ?? '') === 'pending';
    $msg = match (true) {
        $pending => 'This ' . $what . ' is locked. Your request to ' . $info['request']['action'] . ' it is waiting for an admin.',
        $rec['user_id'] !== (int)$me['id'] => 'This ' . $what . ' was entered more than ' . edit_lock_label() . ' ago, so only an admin can change it now.',
        default => ucfirst($what) . 's can only be ' . $verb . ' within ' . edit_lock_label() . ' of being entered. Ask an admin to let you ' . $action . ' this one.',
    };
    $canAsk = $action === 'delete' ? $info['can_request_delete'] : $info['can_request'];
    json_out(['ok' => false, 'error' => $msg, 'code' => 'locked', 'locked' => ['action' => $action, 'can_request' => $canAsk] + $info], 423);
}

/* ------------------------------------------------------------------ requests */

/** Staff ask an admin to reopen a locked record (or delete it), saying why. */
function act_edit_request_create(array $in, array $me): void
{
    $type = (string)($in['type'] ?? '');
    $action = ($in['action'] ?? '') === 'delete' ? 'delete' : 'edit';
    $rec = isset(EDIT_LOCK_TYPES[$type]) ? edit_record($type, (int)($in['id'] ?? 0)) : null;
    if (!$rec) {
        fail('That record is no longer there.', 404);
    }
    $what = EDIT_LOCK_TYPES[$type];
    if ($rec['user_id'] !== (int)$me['id']) {
        fail('You can only ask about records you entered.', 403);
    }
    if ($action === 'delete' && !in_array($type, EDIT_DELETABLE, true)) {
        fail(ucfirst(edit_a($what)) . ' can’t be deleted. Ask to edit it instead.');
    }
    if ($err = edit_closed($rec)) {
        fail($err, 409);
    }
    if (!edit_locked($rec, $me, $action)) {
        fail('You can still ' . $action . ' this ' . $what . ' yourself.', 409);
    }
    if (q("SELECT 1 FROM edit_requests WHERE record_type = ? AND record_id = ? AND user_id = ? AND status = 'pending'", [$type, $rec['id'], $me['id']])->fetchColumn()) {
        fail('You have already asked. Wait for an admin to answer.', 409);
    }
    $reason = str_in($in['reason'] ?? '', 1000);
    if (mb_strlen($reason) < 5) {
        json_out(['ok' => false, 'error' => 'Say what you need to change and why.', 'fields' => ['reason' => 'Say what you need to change and why.']], 422);
    }
    q("INSERT INTO edit_requests (user_id, record_type, record_id, action, reason, label, link, entered_at, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', NOW())", [$me['id'], $type, $rec['id'], $action, $reason, $rec['label'], $rec['admin_link'], $rec['entered']]);
    $id = (int)db()->lastInsertId();
    audit('edit_request', $type, $rec['id'], ['request' => $id, 'action' => $action, 'reason' => $reason]);
    touch_change();
    notify_admins('edit_request', $me['name'] . ' asks to ' . $action . ' ' . edit_a($what), $rec['label'] . "\nWhy: " . $reason, 'edit-requests', true);
    json_out(['ok' => true, 'id' => $id, 'lock' => edit_lock_info($rec, $me)]);
}

/** Admins: every request, waiting ones first. Staff: their own. */
function act_edit_requests_list(array $in, array $me): void
{
    $admin = is_admin($me);
    $show = in_array($in['show'] ?? '', ['pending', 'answered'], true) ? $in['show'] : 'pending';
    $where = [$show === 'pending' ? "r.status = 'pending'" : "r.status <> 'pending'"];
    $p = [];
    if (!$admin) {
        $where[] = 'r.user_id = ?';
        $p[] = $me['id'];
    }
    $rows = q('SELECT r.*, u.name AS user_name, d.name AS decided_by_name FROM edit_requests r JOIN users u ON u.id = r.user_id
        LEFT JOIN users d ON d.id = r.decided_by WHERE ' . implode(' AND ', $where)
        . ' ORDER BY ' . ($show === 'pending' ? 'r.created_at' : 'r.decided_at DESC, r.id DESC') . ' LIMIT 200', $p)->fetchAll();
    $items = array_map(function ($r) use ($admin) {
        $rec = edit_record($r['record_type'], (int)$r['record_id']);
        return [
            'id' => (int)$r['id'], 'user_id' => (int)$r['user_id'], 'user_name' => $r['user_name'], 'type' => $r['record_type'],
            'type_label' => EDIT_LOCK_TYPES[$r['record_type']] ?? $r['record_type'], 'record_id' => (int)$r['record_id'],
            'action' => $r['action'], 'reason' => $r['reason'], 'status' => $r['status'],
            'label' => $rec['label'] ?? $r['label'], 'link' => $rec ? ($admin ? $rec['admin_link'] : $rec['link']) : '', 'gone' => !$rec,
            'closed' => $rec ? edit_closed($rec) : null,
            'entered_at' => $r['entered_at'], 'created_at' => $r['created_at'],
            'decided_by_name' => $r['decided_by_name'], 'decided_at' => $r['decided_at'], 'decision_note' => $r['decision_note'], 'open_until' => $r['open_until'],
        ];
    }, $rows);
    $pending = $admin ? (int)q("SELECT COUNT(*) FROM edit_requests WHERE status = 'pending'")->fetchColumn() : null;
    json_out(['ok' => true, 'items' => $items, 'pending' => $pending, 'reopen_hours' => edit_reopen_hours()]);
}

/** Admin: approve (reopen the record to its owner for a day, or delete it) or decline, with an optional note. */
function act_edit_request_decide(array $in, array $me): void
{
    require_admin();
    $r = q('SELECT * FROM edit_requests WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
    if (!$r) {
        fail('Request not found.', 404);
    }
    if ($r['status'] !== 'pending') {
        fail('This request has already been answered.', 409);
    }
    $approve = ($in['decision'] ?? '') === 'approve';
    $note = str_in($in['note'] ?? '', 1000);
    $type = $r['record_type'];
    $what = EDIT_LOCK_TYPES[$type] ?? 'record';
    $rec = edit_record($type, (int)$r['record_id']);
    if ($approve) {
        if (!$rec) {
            fail('That ' . $what . ' has been deleted, so there’s nothing to approve. Decline the request instead.', 409);
        }
        if ($err = edit_closed($rec)) {
            fail($err . ' Decline the request instead.', 409);
        }
    }
    $until = $approve && $r['action'] === 'edit' ? date('Y-m-d H:i:s', time() + edit_reopen_hours() * 3600) : null;
    if ($approve && $r['action'] === 'delete') {
        if ($type !== 'expense') {
            fail('Only expenses can be deleted this way.', 409);
        }
        delete_txn(load_txn($rec['id'], $me));
    }
    q('UPDATE edit_requests SET status = ?, decided_by = ?, decided_at = NOW(), decision_note = ?, open_until = ? WHERE id = ?',
        [$approve ? 'approved' : 'declined', $me['id'], $note, $until, $r['id']]);
    audit($approve ? 'edit_request_approve' : 'edit_request_decline', $type, (int)$r['record_id'], ['request' => (int)$r['id'], 'action' => $r['action'], 'note' => $note]);
    touch_change();

    $label = $rec['label'] ?? $r['label'];
    if ($approve && $r['action'] === 'delete') {
        $title = 'Your ' . $what . ' was deleted, as you asked';
        $link = '';
    } elseif ($approve) {
        $title = 'You can edit your ' . $what . ' until ' . date('D j M, g:i a', strtotime($until));
        $link = $rec['link'];
    } else {
        $title = 'Your request to ' . $r['action'] . ' ' . edit_a($what) . ' was declined';
        $link = $rec['link'] ?? '';
    }
    notify([(int)$r['user_id']], 'edit_request', $title, $label . ($note !== '' ? "\n" . $me['name'] . ': ' . $note : ''), $link, true);
    json_out(['ok' => true]);
}
