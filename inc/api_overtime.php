<?php
/*
 * Overtime reports. Clocking out after hours records overtime (from the clock), but recorded hours are never paid on their
 * own: the staff member files a report (work completed, achievements, evidence) and an admin or manager verifies how many
 * of those hours were productive. Only verified hours reach payroll (inc/api_payroll.php), at the hourly rate in Pay rules.
 * Sub admins and supervisors can recommend a decision; nobody decides their own claim.
 */

const OVERTIME_STATUS = [
    'open' => 'Not reported',
    'skipped' => 'Skipped',
    'submitted' => 'Awaiting review',
    'approved' => 'Approved',
    'rejected' => 'Rejected',
];
const OVERTIME_TASKS_MIN = 15;
const OVERTIME_RESULTS_MIN = 10;

/** "2h 40m" from minutes. */
function overtime_hm(int $min): string
{
    return intdiv($min, 60) . 'h ' . str_pad((string)($min % 60), 2, '0', STR_PAD_LEFT) . 'm';
}

/** Minutes after work ends (or any time on a day off) before a clock-out counts as overtime. */
function overtime_threshold(): int
{
    return max(1, (int)pay_rules()['overtime_min']);
}

/**
 * Overtime the clock shows for a day. On a working day it runs from the end of work (or the first clock-in, if later) to the
 * day's last clock-out; on a day off the whole day counts. Visits with no clock-out don't count.
 */
function overtime_recorded(int $uid, string $date): array
{
    $r = q('SELECT MIN(in_at) AS first_in, MAX(out_at) AS last_out FROM attendance WHERE user_id = ? AND work_date = ?', [$uid, $date])->fetch();
    if (!$r || !$r['last_out']) {
        return ['minutes' => 0, 'out_at' => null];
    }
    $from = strtotime($r['first_in']);
    if (in_array((int)date('N', strtotime($date)), work_days(), true)) {
        $from = max($from, strtotime($date . ' ' . work_end()));
    }
    return ['minutes' => max(0, intdiv(strtotime($r['last_out']) - $from, 60)), 'out_at' => $r['last_out']];
}

function overtime_amount(int $verifiedMin, float $rate, float $bonus): float
{
    return round($verifiedMin / 60 * $rate + $bonus, 2);
}

/**
 * Bring a day's claim in line with the clock: create it when the day first qualifies, refresh the recorded minutes after
 * later clock-outs or admin corrections, and drop an unanswered claim if the day no longer qualifies. Returns the claim.
 */
function overtime_sync_day(int $uid, string $date): ?array
{
    if ($date < (string)pay_rules()['overtime_reports_from']) {
        return null;
    }
    if (!in_array(q('SELECT role FROM users WHERE id = ?', [$uid])->fetchColumn(), EMPLOYEE_ROLES, true)) {
        return null;
    }
    $rec = overtime_recorded($uid, $date);
    $claim = q('SELECT * FROM overtime_claims WHERE user_id = ? AND work_date = ?', [$uid, $date])->fetch() ?: null;
    if ($rec['minutes'] < overtime_threshold()) {
        if ($claim && in_array($claim['status'], ['open', 'skipped'], true)) {
            delete_attachments_of('overtime', (int)$claim['id']);
            q('DELETE FROM overtime_claims WHERE id = ?', [$claim['id']]);
            return null;
        }
        if (!$claim) {
            return null;
        }
    }
    if (!$claim) {
        q("INSERT IGNORE INTO overtime_claims (user_id, work_date, out_at, recorded_min, status, created_at, updated_at) VALUES (?,?,?,?,'open',NOW(),NOW())",
            [$uid, $date, $rec['out_at'], $rec['minutes']]);
    } elseif ((int)$claim['recorded_min'] !== $rec['minutes'] || $claim['out_at'] !== $rec['out_at']) {
        q('UPDATE overtime_claims SET out_at = ?, recorded_min = ?, updated_at = NOW() WHERE id = ?', [$rec['out_at'], $rec['minutes'], $claim['id']]);
        // A corrected clock can't leave more hours verified than were recorded.
        if ($claim['status'] === 'approved' && (int)$claim['verified_min'] > $rec['minutes'] && !month_locked(substr($date, 0, 7), $uid)) {
            q('UPDATE overtime_claims SET verified_min = ?, amount = ? WHERE id = ?',
                [$rec['minutes'], overtime_amount($rec['minutes'], (float)$claim['rate'], (float)$claim['bonus']), $claim['id']]);
            audit('overtime_clamp', 'overtime', (int)$claim['id'], ['verified_min' => [(int)$claim['verified_min'], $rec['minutes']]]);
        }
    }
    return q('SELECT * FROM overtime_claims WHERE user_id = ? AND work_date = ?', [$uid, $date])->fetch() ?: null;
}

/** Overtime form data to send back after a clock-out, when the day qualifies and its claim hasn't been decided. */
function overtime_after_clock_out(array $me, string $date): ?array
{
    $c = overtime_sync_day($me['id'], $date);
    if (!$c || in_array($c['status'], ['approved', 'rejected'], true) || month_locked(substr($date, 0, 7), $me['id'])) {
        return null;
    }
    return overtime_get_out((int)$c['id'], $me);
}

/** Last day a report for this claim can still be filed. */
function overtime_deadline(string $workDate): string
{
    return date('Y-m-d', strtotime($workDate . ' +' . max(0, (int)pay_rules()['overtime_report_days']) . ' days'));
}

const OVERTIME_SELECT = 'SELECT c.*, u.name AS user_name, d.name AS decided_by_name, r.name AS recommended_by_name FROM overtime_claims c
    JOIN users u ON u.id = c.user_id LEFT JOIN users d ON d.id = c.decided_by LEFT JOIN users r ON r.id = c.recommended_by';

/** A claim as the browser sees it. Money (rate, bonus, amount) is for admins only. */
function overtime_claim_out(array $c, array $me, ?array $locked = null): array
{
    $uid = (int)$c['user_id'];
    $mine = $uid === $me['id'];
    $isLocked = $locked !== null ? isset($locked[$uid . '|' . substr($c['work_date'], 0, 7)]) : month_locked(substr($c['work_date'], 0, 7), $uid);
    $deadline = overtime_deadline($c['work_date']);
    $status = $c['status'];
    // Two hours after it was sent, the report can only be changed if an admin reopens it (inc/edit_lock.php).
    $editLock = $mine && $status === 'submitted' && !$isLocked && $c['submitted_at']
        ? edit_lock_info(['type' => 'overtime', 'id' => (int)$c['id'], 'user_id' => $uid, 'entered' => $c['submitted_at'], 'status' => $status, 'work_date' => $c['work_date']], $me)
        : null;
    $out = [
        'id' => (int)$c['id'], 'user_id' => $uid, 'user_name' => $c['user_name'] ?? '', 'work_date' => $c['work_date'], 'out_at' => $c['out_at'],
        'recorded_min' => (int)$c['recorded_min'], 'status' => $status, 'status_label' => OVERTIME_STATUS[$status] ?? $status,
        'tasks' => (string)$c['tasks'], 'achievements' => (string)$c['achievements'], 'links' => json_decode((string)$c['links'], true) ?: [],
        'submitted_at' => $c['submitted_at'], 'skipped_at' => $c['skipped_at'],
        'recommendation' => $c['recommendation'], 'recommend_note' => $c['recommend_note'], 'recommended_at' => $c['recommended_at'],
        'recommended_by_name' => $c['recommended_by_name'] ?? null,
        'verified_min' => $status === 'approved' ? (int)$c['verified_min'] : null,
        'decided_at' => $c['decided_at'], 'decided_by_name' => $c['decided_by_name'] ?? null, 'decision_note' => $c['decision_note'],
        'deadline' => $deadline, 'locked' => $isLocked,
        // Filing: an unanswered or skipped day within the window, or editing a report not yet decided.
        'can_file' => $mine && !$isLocked && (($status === 'submitted' && !($editLock['locked'] ?? false)) || (in_array($status, ['open', 'skipped'], true) && today() <= $deadline)),
        'edit_lock' => $editLock,
        'can_decide' => !$mine && can_approve_time($me) && !$isLocked && in_array($status, ['submitted', 'approved', 'rejected'], true),
        'can_recommend' => !$mine && has_role($me, ['subadmin', 'supervisor']) && $status === 'submitted',
    ];
    if (is_admin($me)) {
        $out += ['rate' => $c['rate'] === null ? null : (float)$c['rate'], 'bonus' => (float)$c['bonus'], 'amount' => $status === 'approved' ? (float)$c['amount'] : 0.0];
    }
    return $out;
}

/** One claim with its evidence, for the form and the review drawer. */
function overtime_get_out(int $id, array $me): array
{
    $c = q(OVERTIME_SELECT . ' WHERE c.id = ?', [$id])->fetch();
    if (!$c || ((int)$c['user_id'] !== $me['id'] && !is_management($me))) {
        fail('Overtime claim not found.', 404);
    }
    return overtime_claim_out($c, $me) + ['files' => attachments_for('overtime', [$id])[$id] ?? []];
}

/** Locked payroll months for the people and months in a list: ["uid|YYYY-MM" => true]. */
function overtime_locks(array $rows): array
{
    if (!$rows) {
        return [];
    }
    $months = array_unique(array_map(fn($c) => substr($c['work_date'], 0, 7), $rows));
    $locked = [];
    foreach (q('SELECT user_id, month FROM pay_locks WHERE month IN (' . implode(',', array_fill(0, count($months), '?')) . ')', array_values($months))->fetchAll() as $l) {
        $locked[$l['user_id'] . '|' . $l['month']] = true;
    }
    return $locked;
}

/** Reports waiting for a decision (unlocked months), optionally leaving out one person's own. */
function overtime_claims_pending(int $except = 0): array
{
    $rows = q("SELECT c.id, c.user_id, u.name, c.work_date, c.recorded_min, c.recommendation FROM overtime_claims c JOIN users u ON u.id = c.user_id
        WHERE c.status = 'submitted' AND c.user_id <> ? AND NOT EXISTS (SELECT 1 FROM pay_locks l WHERE l.user_id = c.user_id AND l.month = DATE_FORMAT(c.work_date, '%Y-%m'))
        ORDER BY c.work_date, u.name", [$except])->fetchAll();
    return array_map(fn($r) => ['id' => (int)$r['id'], 'user_id' => (int)$r['user_id'], 'name' => $r['name'], 'date' => $r['work_date'],
        'recorded_min' => (int)$r['recorded_min'], 'recommendation' => $r['recommendation']], $rows);
}

/** Overtime days a staff member hasn't answered yet and can still report. */
function overtime_unanswered(int $uid): int
{
    return (int)q("SELECT COUNT(*) FROM overtime_claims WHERE user_id = ? AND status = 'open' AND work_date >= ?",
        [$uid, date('Y-m-d', strtotime('-' . max(0, (int)pay_rules()['overtime_report_days']) . ' days'))])->fetchColumn();
}

function overtime_claim_for_update(int $id): array
{
    $c = $id ? q('SELECT * FROM overtime_claims WHERE id = ?', [$id])->fetch() : null;
    if (!$c) {
        fail('Overtime claim not found.', 404);
    }
    return $c;
}

/** Totals over a list of claims: recorded hours, reports filed, verified hours and (admins) pay. */
function overtime_totals(array $claims): array
{
    $t = ['days' => 0, 'recorded_min' => 0, 'reported' => 0, 'reported_min' => 0, 'awaiting' => 0, 'approved' => 0, 'verified_min' => 0,
        'rejected' => 0, 'unreported' => 0, 'pay' => 0.0];
    foreach ($claims as $c) {
        $t['days']++;
        $t['recorded_min'] += $c['recorded_min'];
        if (in_array($c['status'], ['submitted', 'approved', 'rejected'], true)) {
            $t['reported']++;
            $t['reported_min'] += $c['recorded_min'];
        }
        match ($c['status']) {
            'submitted' => $t['awaiting']++,
            'approved' => $t['approved']++,
            'rejected' => $t['rejected']++,
            default => $t['unreported']++,
        };
        if ($c['status'] === 'approved') {
            $t['verified_min'] += (int)$c['verified_min'];
            $t['pay'] += (float)($c['amount'] ?? 0);
        }
    }
    $t['pay'] = round($t['pay'], 2);
    return $t;
}

/** Claims matching the dashboard filters: from, to, user_id, status (review | approved | rejected | unreported). */
function overtime_query(array $in, ?int $uid = null, bool $withStatus = true): array
{
    $from = valid_date($in['from'] ?? null) ? $in['from'] : date('Y-m-01');
    $to = valid_date($in['to'] ?? null) ? $in['to'] : today();
    if ($from > $to) {
        [$from, $to] = [$to, $from];
    }
    $w = ['c.work_date BETWEEN ? AND ?'];
    $p = [$from, $to];
    $uid = $uid ?? (!empty($in['user_id']) ? (int)$in['user_id'] : null);
    if ($uid) {
        $w[] = 'c.user_id = ?';
        $p[] = $uid;
    }
    $st = $withStatus ? (string)($in['status'] ?? '') : '';
    $map = ['review' => ['submitted'], 'approved' => ['approved'], 'rejected' => ['rejected'], 'unreported' => ['open', 'skipped']];
    if (isset($map[$st])) {
        $w[] = 'c.status IN (' . implode(',', array_fill(0, count($map[$st]), '?')) . ')';
        array_push($p, ...$map[$st]);
    }
    $rows = q(OVERTIME_SELECT . ' WHERE ' . implode(' AND ', $w) . " ORDER BY (c.status = 'submitted') DESC, c.work_date DESC, u.name", $p)->fetchAll();
    return [$from, $to, $rows];
}

/* ----------------------------------------------------------------- actions */

/** Staff: their own overtime days for a month, plus any days still waiting for a report. */
function act_overtime_mine(array $in, array $me): void
{
    $month = valid_month($in['month'] ?? null) ? $in['month'] : date('Y-m');
    [, , $rows] = overtime_query(['from' => $month . '-01', 'to' => date('Y-m-t', strtotime($month . '-01'))], $me['id']);
    $locked = overtime_locks($rows);
    $items = array_map(fn($c) => overtime_claim_out($c, $me, $locked), $rows);
    $files = attachments_for('overtime', array_column($items, 'id'));
    foreach ($items as &$it) {
        $it['files'] = $files[$it['id']] ?? [];
    }
    unset($it);
    // Days from another month that can still be reported (e.g. yesterday, at the start of a new month).
    $open = q(OVERTIME_SELECT . " WHERE c.user_id = ? AND c.status IN ('open','skipped') AND c.work_date >= ? AND c.work_date NOT BETWEEN ? AND ? ORDER BY c.work_date",
        [$me['id'], date('Y-m-d', strtotime('-' . max(0, (int)pay_rules()['overtime_report_days']) . ' days')), $month . '-01', date('Y-m-t', strtotime($month . '-01'))])->fetchAll();
    $toFile = array_values(array_filter(array_map(fn($c) => overtime_claim_out($c, $me) + ['files' => []], $open), fn($c) => $c['can_file']));
    $r = pay_rules();
    $totals = overtime_totals($rows);
    unset($totals['pay']); // pay shows on My pay once the month is published
    json_out(['ok' => true, 'month' => $month, 'items' => $items, 'to_file' => $toFile, 'totals' => $totals,
        'rules' => ['overtime_min' => (int)$r['overtime_min'], 'report_days' => (int)$r['overtime_report_days'], 'from' => $r['overtime_reports_from']]]);
}

/** Management dashboard: claims in a date range with recorded vs verified totals, overall and per staff member. */
function act_overtime_list(array $in, array $me): void
{
    require_management();
    [$from, $to, $rows] = overtime_query($in);
    [, , $all] = overtime_query($in, null, false); // KPIs ignore the status filter
    $locked = overtime_locks($rows);
    $items = array_map(fn($c) => overtime_claim_out($c, $me, $locked), $rows);
    $files = attachments_for('overtime', array_column($items, 'id'));
    foreach ($items as &$it) {
        $it['file_count'] = count($files[$it['id']] ?? []);
        $it['thumbs'] = array_slice($files[$it['id']] ?? [], 0, 4);
    }
    unset($it);
    $byUser = [];
    foreach ($all as $c) {
        $byUser[(int)$c['user_id']]['name'] = $c['user_name'];
        $byUser[(int)$c['user_id']]['rows'][] = $c;
    }
    $staff = [];
    foreach ($byUser as $uid => $u) {
        $t = overtime_totals($u['rows']);
        if (!is_admin($me)) {
            unset($t['pay']);
        }
        $staff[] = ['user_id' => $uid, 'name' => $u['name']] + $t;
    }
    usort($staff, fn($a, $b) => $b['recorded_min'] <=> $a['recorded_min'] ?: strcmp($a['name'], $b['name']));
    $totals = overtime_totals($all);
    if (!is_admin($me)) {
        unset($totals['pay']);
    }
    $r = pay_rules();
    json_out(['ok' => true, 'from' => $from, 'to' => $to, 'items' => $items, 'totals' => $totals, 'staff' => $staff,
        'can_decide' => can_approve_time($me), 'can_recommend' => has_role($me, ['subadmin', 'supervisor']),
        'rules' => ['overtime_min' => (int)$r['overtime_min'], 'report_days' => (int)$r['overtime_report_days'], 'from' => $r['overtime_reports_from']]
            + (is_admin($me) ? ['rate' => (float)$r['overtime_rate']] : [])]);
}

/** One claim with the day's clock-ins (times, places, selfies) and the evidence. */
function act_overtime_get(array $in, array $me): void
{
    $c = overtime_get_out((int)($in['id'] ?? 0), $me);
    $visits = attendance_with_photos(q('SELECT ' . ATT_COLS . ' FROM attendance a JOIN users u ON u.id = a.user_id WHERE a.user_id = ? AND a.work_date = ? ORDER BY a.in_at',
        [$c['user_id'], $c['work_date']])->fetchAll());
    $r = pay_rules();
    json_out(['ok' => true, 'claim' => $c, 'visits' => $visits, 'work_end' => work_end(),
        'work_day' => in_array((int)date('N', strtotime($c['work_date'])), work_days(), true)]
        + (is_admin($me) ? ['rate' => (float)$r['overtime_rate']] : []));
}

/** Staff file (or edit, until it's decided) the report for an overtime day: what they did, what it achieved, and evidence. */
function act_overtime_submit(array $in, array $me): void
{
    $c = overtime_claim_for_update((int)($in['id'] ?? 0));
    if ((int)$c['user_id'] !== $me['id']) {
        fail('You can only report your own overtime.', 403);
    }
    if ($c['status'] === 'submitted') {
        require_unlocked('overtime', (int)$c['id'], $me); // an edit after the edit lock (inc/edit_lock.php)
    }
    $out = overtime_claim_out($c, $me);
    if (!$out['can_file']) {
        fail(match (true) {
            $out['locked'] => 'Payroll for this month is closed, so this report can\'t be changed.',
            in_array($c['status'], ['approved', 'rejected'], true) => 'This overtime has already been decided.',
            default => 'The time to report this overtime has passed (it was ' . date('j M', strtotime($out['deadline'])) . ').',
        }, 403);
    }
    $tasks = str_in($in['tasks'] ?? '', 4000);
    $results = str_in($in['achievements'] ?? '', 4000);
    $errors = [];
    if (mb_strlen($tasks) < OVERTIME_TASKS_MIN) {
        $errors['tasks'] = 'Describe the tasks you did during the extra time.';
    }
    if (mb_strlen($results) < OVERTIME_RESULTS_MIN) {
        $errors['achievements'] = 'Say what you actually achieved: the results of the extra hours.';
    }
    $links = job_links_in($in['links'] ?? []);
    $existing = (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type = 'overtime' AND owner_id = ?", [$c['id']])->fetchColumn();
    if ($err = check_uploads('files', $existing, OVERTIME_TYPES)) {
        $errors['evidence'] = $err;
    } elseif ($existing + count(uploaded_files('files')) + count($links) === 0) {
        $errors['evidence'] = 'Add evidence: a photo, screenshot, video, document or link.';
    }
    if ($errors) {
        json_out(['ok' => false, 'error' => 'Check the highlighted fields.', 'fields' => $errors], 422);
    }
    $first = $c['status'] !== 'submitted';
    db()->beginTransaction();
    q("UPDATE overtime_claims SET status = 'submitted', tasks = ?, achievements = ?, links = ?, submitted_at = COALESCE(submitted_at, NOW()), skipped_at = NULL,
        updated_at = NOW() WHERE id = ?", [$tasks, $results, $links ? json_encode($links, JSON_UNESCAPED_SLASHES) : null, $c['id']]);
    save_uploads('overtime', (int)$c['id'], $me['id'], 'files', OVERTIME_TYPES);
    db()->commit();
    audit($first ? 'overtime_submit' : 'overtime_edit', 'overtime', (int)$c['id'], ['date' => $c['work_date'], 'recorded_min' => (int)$c['recorded_min']]);
    if ($first) {
        notify_approvers('overtime', "Overtime report: {$me['name']}, " . overtime_hm((int)$c['recorded_min']) . ' on ' . date('D j M', strtotime($c['work_date'])),
            mb_substr($results, 0, 300), 'overtime/' . $c['id'], false, $me['id']);
    }
    touch_change();
    json_out(['ok' => true, 'claim' => overtime_get_out((int)$c['id'], $me)]);
}

/** Staff choose not to report an overtime day now. It isn't payable, but can still be reported within the window. */
function act_overtime_skip(array $in, array $me): void
{
    $c = overtime_claim_for_update((int)($in['id'] ?? 0));
    if ((int)$c['user_id'] !== $me['id']) {
        fail('You can only answer for your own overtime.', 403);
    }
    if ($c['status'] === 'open') {
        q("UPDATE overtime_claims SET status = 'skipped', skipped_at = NOW(), updated_at = NOW() WHERE id = ?", [$c['id']]);
        audit('overtime_skip', 'overtime', (int)$c['id'], ['date' => $c['work_date']]);
        touch_change();
    }
    json_out(['ok' => true, 'deadline' => overtime_deadline($c['work_date'])]);
}

/** Sub admins and supervisors recommend approving or rejecting a claim; admins and managers decide. */
function act_overtime_recommend(array $in, array $me): void
{
    if (!has_role($me, ['subadmin', 'supervisor'])) {
        fail('Only sub admins and supervisors recommend on overtime.', 403);
    }
    $c = overtime_claim_for_update((int)($in['id'] ?? 0));
    if ((int)$c['user_id'] === $me['id']) {
        fail('You can\'t recommend on your own overtime.', 403);
    }
    if ($c['status'] !== 'submitted') {
        fail('This overtime isn\'t waiting for a decision.');
    }
    $approve = ($in['recommendation'] ?? '') === 'approve';
    $note = str_in($in['note'] ?? '', 500);
    if (!$approve && $note === '') {
        fail('Say why you recommend rejecting it.');
    }
    q('UPDATE overtime_claims SET recommendation = ?, recommend_note = ?, recommended_by = ?, recommended_at = NOW(), updated_at = NOW() WHERE id = ?',
        [$approve ? 'approve' : 'reject', $note, $me['id'], $c['id']]);
    audit('overtime_recommend', 'overtime', (int)$c['id'], ['recommend' => $approve ? 'approve' : 'reject']);
    $name = (string)q('SELECT name FROM users WHERE id = ?', [$c['user_id']])->fetchColumn();
    notify_approvers('overtime', "{$me['name']} recommends " . ($approve ? 'approving' : 'rejecting') . " $name's overtime",
        date('D j M', strtotime($c['work_date'])) . ', ' . overtime_hm((int)$c['recorded_min']) . ' recorded.' . ($note !== '' ? "\n$note" : ''),
        'overtime/' . $c['id'], false, $me['id']);
    touch_change();
    json_out(['ok' => true, 'claim' => overtime_get_out((int)$c['id'], $me)]);
}

/**
 * Admins and managers approve (setting how many of the recorded hours were productive) or reject a reported claim.
 * A decision can be changed until the month's payroll is locked. Only admins add a bonus.
 */
function act_overtime_decide(array $in, array $me): void
{
    if (!can_approve_time($me)) {
        fail('Only admins and managers decide overtime.', 403);
    }
    $c = overtime_claim_for_update((int)($in['id'] ?? 0));
    if ((int)$c['user_id'] === $me['id']) {
        fail('Someone else must decide your own overtime.', 403);
    }
    if (!in_array($c['status'], ['submitted', 'approved', 'rejected'], true)) {
        fail('There\'s no report for this overtime, so it can\'t be approved.');
    }
    if (month_locked(substr($c['work_date'], 0, 7), (int)$c['user_id'])) {
        fail('Payroll for this month is locked. Unlock it on the Payroll page first.');
    }
    $approve = ($in['decision'] ?? '') === 'approve';
    $note = str_in($in['note'] ?? '', 500);
    $recorded = (int)$c['recorded_min'];
    $verified = 0;
    $rate = null;
    $bonus = 0.0;
    $errors = [];
    if ($approve) {
        $verified = isset($in['verified_min']) ? (int)$in['verified_min'] : (int)round((float)($in['verified_hours'] ?? 0) * 60);
        if ($verified <= 0) {
            $errors['verified'] = 'Enter the time you accept as productive, or reject the claim.';
        } elseif ($verified > $recorded) {
            $errors['verified'] = 'Verified time can\'t be more than the ' . overtime_hm($recorded) . ' recorded.';
        } elseif ($verified < $recorded && $note === '') {
            $errors['note'] = 'Say why fewer hours are accepted than were recorded.';
        }
        $rate = (float)pay_rules()['overtime_rate'];
        $bonus = is_admin($me) ? money_in($in['bonus'] ?? 0) : (float)$c['bonus'];
        if ($bonus < 0) {
            $errors['bonus'] = 'A bonus can\'t be negative.';
        }
    } elseif ($note === '') {
        $errors['note'] = 'Say why the overtime is rejected.';
    }
    if ($errors) {
        json_out(['ok' => false, 'error' => 'Check the highlighted fields.', 'fields' => $errors], 422);
    }
    $amount = $approve ? overtime_amount($verified, $rate, $bonus) : 0;
    q('UPDATE overtime_claims SET status = ?, verified_min = ?, rate = ?, bonus = ?, amount = ?, decided_by = ?, decided_at = NOW(), decision_note = ?, updated_at = NOW()
        WHERE id = ?', [$approve ? 'approved' : 'rejected', $approve ? $verified : null, $rate, $bonus, $amount, $me['id'], $note, $c['id']]);
    audit($approve ? 'overtime_approve' : 'overtime_reject', 'overtime', (int)$c['id'],
        ['user' => (int)$c['user_id'], 'date' => $c['work_date'], 'recorded_min' => $recorded, 'verified_min' => $verified, 'bonus' => $bonus, 'amount' => $amount]);
    $day = date('D j M', strtotime($c['work_date']));
    notify([(int)$c['user_id']], 'overtime', $approve ? "Overtime approved: " . overtime_hm($verified) . " for $day" : "Overtime not approved for $day",
        $approve ? ($verified < $recorded ? overtime_hm($verified) . ' of ' . overtime_hm($recorded) . ' accepted. ' : 'All recorded time accepted. ') . $note
            . ($bonus > 0 ? "\nA productivity bonus was added." : '') : $note, 'my-overtime');
    touch_change();
    json_out(['ok' => true, 'claim' => overtime_get_out((int)$c['id'], $me)]);
}

function act_overtime_export(array $in, array $me): void
{
    require_management();
    [$from, $to, $rows] = overtime_query($in);
    $admin = is_admin($me);
    $files = attachments_for('overtime', array_column($rows, 'id'));
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="overtime-' . $from . '-to-' . $to . '.csv"');
    $out = fopen('php://output', 'w');
    fwrite($out, "\xEF\xBB\xBF");
    fputcsv($out, array_merge(['Staff', 'Date', 'Clocked out', 'Recorded hours', 'Status', 'Verified hours', 'Work completed', 'Achievements', 'Evidence files',
        'Links', 'Recommendation', 'Decided by', 'Decision note'], $admin ? ['Rate per hour', 'Bonus', 'Overtime pay'] : []));
    foreach ($rows as $c) {
        $approved = $c['status'] === 'approved';
        fputcsv($out, array_map(fn($v) => csv_safe((string)$v), array_merge([
            $c['user_name'], $c['work_date'], $c['out_at'] ? date('H:i', strtotime($c['out_at'])) : '', round((int)$c['recorded_min'] / 60, 2),
            OVERTIME_STATUS[$c['status']] ?? $c['status'], $approved ? round((int)$c['verified_min'] / 60, 2) : '',
            (string)$c['tasks'], (string)$c['achievements'], count($files[(int)$c['id']] ?? []), implode(' ', json_decode((string)$c['links'], true) ?: []),
            $c['recommendation'] ? $c['recommendation'] . ($c['recommended_by_name'] ? ' (' . $c['recommended_by_name'] . ')' : '') : '',
            (string)$c['decided_by_name'], (string)$c['decision_note'],
        ], $admin ? [$c['rate'] ?? '', $approved ? $c['bonus'] : '', $approved ? $c['amount'] : ''] : [])));
    }
    exit;
}
