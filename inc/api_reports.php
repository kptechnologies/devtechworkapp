<?php
/* Daily work reports */

const REPORT_LIST_COLS = 'r.id, r.user_id, u.name AS user_name, r.report_date, r.location, r.work_type, r.finished, r.lesson,
    r.classes_taught, r.laptops_total, r.laptops_faulty, r.laptop_resolved, r.complaint, r.followup, r.urgent, r.installation,
    r.issues_closed, r.priority, r.stock_short, r.source, r.created_at, r.updated_at';

/** Summary columns stored alongside the JSON so lists and dashboards stay fast. */
function report_summary(array $d): array
{
    $d = report_normalize($d);
    $duties = (array)$d['duties'];
    $did = fn(string $duty) => in_array($duty, $duties, true) ? 'Yes' : 'No';
    // Laptops repaired on a maintenance visit count as faulty laptops when there's no lab count.
    $faulty = (int)($d['laptops_faulty'] ?? 0);
    $resolved = (string)($d['laptop_resolved'] ?? '');
    $laptops = array_filter((array)($d['devices'] ?? []), fn($r) => in_array($r['device'] ?? '', ['Laptop', 'Desktop computer'], true));
    if (!$faulty && $laptops) {
        $faulty = count($laptops);
        $fixed = count(array_filter($laptops, fn($r) => ($r['status'] ?? '') === 'Fixed'));
        $resolved = $fixed === $faulty ? 'Yes – fixed' : ($fixed ? 'Partially resolved' : 'No – pending');
    }
    return [
        'location'        => mb_substr((string)($d['location'] ?? ''), 0, 120),
        'work_type'       => mb_substr($duties ? implode(', ', $duties) : (string)($d['work_type'] ?? ''), 0, 120),
        'finished'        => mb_substr((string)($d['finished'] ?? ''), 0, 60),
        'lesson'          => $duties ? $did(DUTY_CLASS) : mb_substr((string)($d['lesson'] ?? ''), 0, 10),
        'classes_taught'  => (int)($d['classes_taught'] ?? 0),
        'laptops_total'   => (int)($d['laptops_total'] ?? 0),
        'laptops_faulty'  => $faulty,
        'laptop_resolved' => mb_substr($resolved, 0, 60),
        'complaint'       => mb_substr((string)($d['complaint'] ?? ''), 0, 120),
        'followup'        => mb_substr((string)($d['followup'] ?? ''), 0, 120),
        'urgent'          => mb_substr((string)($d['urgent'] ?? ''), 0, 60),
        'installation'    => $duties ? (in_array(DUTY_INSTALL, $duties, true) || in_array(DUTY_MAINT, $duties, true) ? 'Yes' : 'No')
            : mb_substr((string)($d['install'] ?? ''), 0, 10),
        'priority'        => report_priority($d),
        'stock_short'     => (int)($d['stock_check']['short'] ?? 0),
    ];
}

/** Highest of the staff member's own rating and the priority of devices still not fixed: '', Normal, High or Urgent. */
function report_priority(array $d): string
{
    $levels = array_merge([(string)($d['issue_priority'] ?? '')], array_map(fn($x) => (string)($x['priority'] ?? ''), pending_devices($d)));
    foreach (['Urgent', 'High', 'Normal'] as $p) {
        if (in_array($p, $levels, true)) {
            return $p;
        }
    }
    return '';
}

const PRIORITY_ORDER = "FIELD(r.priority, 'High', 'Urgent') DESC";

/** Device entries from a maintenance report that still need attention. */
function pending_devices(array $d): array
{
    return array_values(array_filter((array)($d['devices'] ?? []), fn($r) => ($r['status'] ?? '') !== '' && ($r['status'] ?? '') !== 'Fixed'));
}

function report_where(array $in, array $me, array &$params): string
{
    $w = ['1=1'];
    if (!is_management($me)) {
        $w[] = 'r.user_id = ?';
        $params[] = $me['id'];
    } elseif (!empty($in['user_id'])) {
        $w[] = 'r.user_id = ?';
        $params[] = (int)$in['user_id'];
    }
    if (valid_date($in['from'] ?? null)) {
        $w[] = 'r.report_date >= ?';
        $params[] = $in['from'];
    }
    if (valid_date($in['to'] ?? null)) {
        $w[] = 'r.report_date <= ?';
        $params[] = $in['to'];
    }
    if (!empty($in['location'])) {
        $w[] = 'r.location = ?';
        $params[] = (string)$in['location'];
    }
    if (!empty($in['finished'])) {
        $w[] = 'r.finished = ?';
        $params[] = (string)$in['finished'];
    }
    if (!empty($in['work_type'])) {
        $w[] = 'r.work_type = ?';
        $params[] = (string)$in['work_type'];
    }
    if (!empty($in['q'])) {
        $w[] = '(r.data LIKE ? OR u.name LIKE ?)';
        $like = '%' . str_in($in['q'], 100) . '%';
        $params[] = $like;
        $params[] = $like;
    }
    return implode(' AND ', $w);
}

function act_reports_list(array $in, array $me): void
{
    $params = [];
    $where = report_where($in, $me, $params);
    $limit = min(1000, max(1, (int)($in['limit'] ?? 500)));
    $rows = q('SELECT ' . REPORT_LIST_COLS . " FROM reports r JOIN users u ON u.id = r.user_id WHERE $where
               ORDER BY r.report_date DESC, r.id DESC LIMIT $limit", $params)->fetchAll();
    $files = attachments_for('report', array_column($rows, 'id'));
    foreach ($rows as &$r) {
        $r['files'] = count($files[(int)$r['id']] ?? []);
    }
    json_out(['ok' => true, 'items' => $rows]);
}

/**
 * Reports to read day by day: each with its full answers and photos, plus (for management)
 * the staff who clocked in on a day but sent no report for it.
 */
function act_reports_feed(array $in, array $me): void
{
    $to = valid_date($in['to'] ?? null) ? $in['to'] : today();
    $from = valid_date($in['from'] ?? null) ? $in['from'] : date('Y-m-d', strtotime($to . ' -6 days'));
    if ($from > $to) {
        [$from, $to] = [$to, $from];
    }
    $limit = 400;
    $params = [];
    $filters = ['from' => $from, 'to' => $to] + array_intersect_key($in, array_flip(['user_id', 'location', 'q']));
    $where = report_where($filters, $me, $params);
    $rows = q('SELECT ' . REPORT_LIST_COLS . ", r.data FROM reports r JOIN users u ON u.id = r.user_id WHERE $where
               ORDER BY r.report_date DESC, r.created_at DESC, r.id DESC LIMIT $limit", $params)->fetchAll();
    $files = attachments_for('report', array_column($rows, 'id'));
    $handover = handover_photos(array_column($rows, 'id'));
    $deadline = (string)(pay_rules()['report_deadline'] ?? '');
    foreach ($rows as &$r) {
        $r['data'] = report_normalize(json_decode($r['data'], true) ?: []);
        $r['attachments'] = $files[(int)$r['id']] ?? [];
        $r['handover_photos'] = $handover[(int)$r['id']] ?? [];
        $r['late'] = $deadline !== '' && $r['source'] === 'app' && strtotime($r['created_at']) > strtotime($r['report_date'] . ' ' . $deadline);
    }
    unset($r);

    $missing = [];
    if (is_management($me) && empty($in['q']) && empty($in['location'])) {
        $p = [$from, $to];
        $who = '';
        if (!empty($in['user_id'])) {
            $who = ' AND a.user_id = ?';
            $p[] = (int)$in['user_id'];
        }
        $gone = q("SELECT DISTINCT a.work_date, u.id, u.name FROM attendance a JOIN users u ON u.id = a.user_id
                   WHERE a.work_date BETWEEN ? AND ?$who AND u.role IN ('staff','supervisor','subadmin','manager')
                     AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.user_id = a.user_id AND r.report_date = a.work_date)
                   ORDER BY u.name", $p)->fetchAll();
        foreach ($gone as $m) {
            $missing[$m['work_date']][] = ['id' => (int)$m['id'], 'name' => $m['name']];
        }
    }
    json_out(['ok' => true, 'from' => $from, 'to' => $to, 'deadline' => $deadline, 'items' => $rows, 'missing' => $missing,
        'truncated' => count($rows) >= $limit]);
}

/** Handover photos of reports: report id => [question id => attachment]. */
function handover_photos(array $reportIds): array
{
    $out = [];
    foreach (HANDOVER_PHOTOS as $field => $type) {
        foreach (attachments_for($type, $reportIds) as $rid => $files) {
            $out[$rid][$field] = end($files);
        }
    }
    return $out;
}

/**
 * Check the handover photos sent with a report: one image per question. Each is needed on a new report when
 * the question is asked; when editing, a photo is only replaced if a new one is sent. Returns [question id => attachment type].
 */
function handover_uploads(array $data, ?array $existing, array &$errors): array
{
    $fields = report_fields();
    $out = [];
    foreach (HANDOVER_PHOTOS as $field => $type) {
        if (!field_visible($fields[$field], $data)) {
            continue;
        }
        $files = uploaded_files($field);
        if (!$files) {
            if (!$existing && !empty($fields[$field]['req'])) {
                $errors[$field] = 'Take this photo before you send the report.';
            }
            continue;
        }
        if (count($files) > 1) {
            $errors[$field] = 'Add one photo here.';
        } elseif ($err = check_uploads($field, 0)) {
            $errors[$field] = $err;
        } elseif (!str_starts_with(upload_mime($files[0], UPLOAD_TYPES), 'image/')) {
            $errors[$field] = 'This needs a photo, not a document.';
        } else {
            $out[$field] = $type;
        }
    }
    return $out;
}

/**
 * The last stock count at a school before this report, from a report's Handover step or an admin's record:
 * by date, then by when it was made. $excludeId: the report being edited, so only counts made before it count.
 */
function previous_handover(string $location, string $date, int $excludeId = 0): ?array
{
    if ($location === '') {
        return null;
    }
    $f = ['location' => $location, 'to' => $date];
    if ($excludeId) {
        $made = q('SELECT created_at FROM reports WHERE id = ?', [$excludeId])->fetchColumn();
        $f += ['exclude_report' => $excludeId] + ($made ? ['before' => [$date, $made]] : []);
    }
    [$from, $p] = stock_union($f);
    $r = q("SELECT k.* FROM $from ORDER BY k.report_date DESC, k.created_at DESC, k.id DESC LIMIT 1", $p)->fetch();
    return $r ? with_stock_photos([handover_entry($r)])[0] : null;
}

/** Reports with a stock count. */
const HANDOVER_HAS_STOCK = "r.data LIKE '%\"stock\":[{%'";

/**
 * Every stock count as one table (alias k), from the two places counts are made: the report's Handover step and an
 * admin's record at a school (stock_records). Columns: src ('report' or 'admin'), id, user_id, user_name, user_active,
 * report_date, created_at, data, location, short. Filters go into each half so the indexes on school and date are used:
 * location, user_id, from, to, short (items went down), disputed (the next person's takeover check didn't match),
 * before ([date, created_at]: made before that), exclude_report.
 * Returns [the FROM clause, its parameters].
 */
function stock_union(array $f): array
{
    $half = function (bool $report) use ($f): array {
        [$a, $loc, $date, $short] = $report ? ['r', 'r.location', 'r.report_date', 'r.stock_short'] : ['s', 's.school', 's.count_date', 's.short'];
        $w = $report ? [HANDOVER_HAS_STOCK] : ['1=1'];
        $p = [];
        foreach (['location' => "$loc = ?", 'user_id' => "$a.user_id = ?", 'from' => "$date >= ?", 'to' => "$date <= ?"] as $k => $sql) {
            if (isset($f[$k]) && $f[$k] !== '') {
                $w[] = $sql;
                $p[] = $f[$k];
            }
        }
        if (!empty($f['short'])) {
            $w[] = "$short > 0";
        }
        if (!empty($f['disputed'])) {
            // The next person found something different when they took over (stock_takeovers).
            $w[] = "EXISTS (SELECT 1 FROM stock_takeovers t WHERE t.count_src = '" . ($report ? 'report' : 'admin') . "' AND t.count_id = $a.id AND t.status = 'disputed')";
        }
        if (!empty($f['before'])) {
            $w[] = "($date < ? OR ($date = ? AND $a.created_at < ?))";
            array_push($p, $f['before'][0], $f['before'][0], $f['before'][1]);
        }
        if ($report && !empty($f['exclude_report'])) {
            $w[] = 'r.id <> ?';
            $p[] = (int)$f['exclude_report'];
        }
        $cols = $report
            ? "'report' AS src, r.id, r.user_id, u.name AS user_name, u.active AS user_active, r.report_date, r.created_at, r.data, r.location, r.stock_short AS short FROM reports r"
            : "'admin', s.id, s.user_id, u.name, u.active, s.count_date, s.created_at, s.data, s.school, s.short FROM stock_records s";
        return ["SELECT $cols JOIN users u ON u.id = $a.user_id WHERE " . implode(' AND ', $w), $p];
    };
    [$r, $rp] = $half(true);
    [$s, $sp] = $half(false);
    return ["($r UNION ALL $s) k", array_merge($rp, $sp)];
}

/** Why an admin recorded stock at a school. */
const STOCK_REASONS = ['start' => 'Starting count', 'delivered' => 'Delivered items', 'collected' => 'Collected items',
    'check' => 'Stock check', 'correction' => 'Correction'];

/** One stock count (a row of stock_union()): who counted, when, the laptops and each item, and for an admin's record why. */
function handover_entry(array $r): array
{
    $d = json_decode($r['data'], true) ?: [];
    return [
        'id' => (int)$r['id'], 'source' => $r['src'] ?? 'report', 'user_id' => (int)$r['user_id'], 'user_name' => $r['user_name'],
        'report_date' => $r['report_date'], 'created_at' => $r['created_at'],
        'laptops' => ['total' => $d['laptops_total'] ?? '', 'ok' => $d['laptops_ok'] ?? '', 'faulty' => $d['laptops_faulty'] ?? ''],
        'stock' => array_values((array)($d['stock'] ?? [])),
        'reason' => $d['reason'] ?? '', 'reason_label' => STOCK_REASONS[$d['reason'] ?? ''] ?? '', 'note' => $d['note'] ?? '',
    ];
}

/** Counts with their photos: a report's handover photos (by question), or the photos added to an admin's record (a list). */
function with_stock_photos(array $counts): array
{
    $ids = fn($src) => array_column(array_filter($counts, fn($c) => $c['source'] === $src), 'id');
    $report = handover_photos($ids('report'));
    $admin = attachments_for('stock', $ids('admin'));
    foreach ($counts as &$c) {
        $c['photos'] = $c['source'] === 'admin' ? ($admin[$c['id']] ?? []) : ($report[$c['id']] ?? (object)[]);
    }
    unset($c);
    return $counts;
}

/** What changed since the last handover at this school. 'short' counts the items (and laptops) there are fewer of. */
function stock_check(array $data, ?array $prev): ?array
{
    if (!$prev) {
        return null;
    }
    $totals = function (array $rows): array {
        $t = [];
        foreach ($rows as $row) {
            $k = mb_strtolower(trim((string)($row['item'] ?? '')));
            if ($k !== '') {
                $t[$k] = ['item' => $row['item'], 'n' => ($t[$k]['n'] ?? 0) + (float)($row['count'] ?? 0)];
            }
        }
        return $t;
    };
    $was = $totals($prev['stock']);
    $now = $totals((array)$data['stock']);
    $changes = [];
    if (is_numeric($prev['laptops']['total']) && is_numeric($data['laptops_total'] ?? '') && (float)$prev['laptops']['total'] != (float)$data['laptops_total']) {
        $changes[] = ['item' => 'Laptops', 'before' => 0 + $prev['laptops']['total'], 'now' => 0 + $data['laptops_total']];
    }
    foreach (array_keys($was + $now) as $k) {
        $before = $was[$k]['n'] ?? 0;
        $after = $now[$k]['n'] ?? 0;
        if ($before != $after) {
            $changes[] = ['item' => $now[$k]['item'] ?? $was[$k]['item'], 'before' => $before, 'now' => $after];
        }
    }
    return [
        'report_id' => $prev['id'], 'source' => $prev['source'] ?? 'report', 'by' => $prev['user_name'], 'date' => $prev['report_date'],
        'changes' => $changes, 'short' => count(array_filter($changes, fn($c) => $c['now'] < $c['before'])),
    ] + (isset($prev['takeover']) ? ['takeover' => $prev['takeover']] : []); // compared with what was found at takeover (with_takeover())
}

/** The last handover at a school, for whoever is reporting from it now. Photos only for those who may see them. */
function act_report_handover(array $in, array $me): void
{
    $location = str_in($in['location'] ?? '', 120);
    $date = valid_date($in['date'] ?? null) ? $in['date'] : today();
    $id = (int)($in['id'] ?? 0);
    $prev = previous_handover($location, $date, $id);
    if ($prev && !can_view_handover($location, $me)) {
        $prev['photos'] = [];
    }
    if ($prev) {
        // The sender's takeover check of it, and whether they can make one now (only of the latest count, on its day).
        $owner = $id ? (int)q('SELECT user_id FROM reports WHERE id = ?', [$id])->fetchColumn() : (int)$me['id'];
        $state = $owner === (int)$me['id'] ? takeover_state(stock_latest($location), $location, $me) : ['can' => false, 'count' => null];
        $same = $state['count'] && $state['count']['source'] === $prev['source'] && $state['count']['id'] === $prev['id'];
        $prev['takeover'] = ['mine' => takeover_of($owner, $prev), 'can' => $same && $state['can'], 'self' => $owner === (int)$me['id']];
    }
    json_out(['ok' => true, 'handover' => $prev]);
}

function load_report(int $id, array $me): array
{
    $r = q('SELECT r.*, u.name AS user_name, u.email AS user_email FROM reports r JOIN users u ON u.id = r.user_id WHERE r.id = ?', [$id])->fetch();
    if (!$r) {
        fail('Report not found.', 404);
    }
    if (!is_management($me) && (int)$r['user_id'] !== $me['id']) {
        fail('You can only view your own reports.', 403);
    }
    $r['data'] = report_normalize(json_decode($r['data'], true) ?: []);
    return $r;
}

function act_report_get(array $in, array $me): void
{
    $r = load_report((int)($in['id'] ?? 0), $me);
    $r['attachments'] = attachments_for('report', [$r['id']])[(int)$r['id']] ?? [];
    $r['handover_photos'] = handover_photos([(int)$r['id']])[(int)$r['id']] ?? [];
    $r['expenses'] = q("SELECT id, category, amount, status, txn_date FROM wallet_txns WHERE report_id = ? ORDER BY id", [$r['id']])->fetchAll();
    $r['lock'] = edit_lock_for('report', (int)$r['id'], $me);
    json_out(['ok' => true, 'report' => $r]);
}

function act_report_save(array $in, array $me): void
{
    $id = (int)($in['id'] ?? 0);
    $existing = $id ? load_report($id, $me) : null;
    if ($existing) {
        require_unlocked('report', $id, $me); // two hours after it was sent, only an admin changes it (inc/edit_lock.php)
    }
    [$data, $errors] = clean_report((array)($in['data'] ?? []), $existing['data'] ?? null);
    $handover = handover_uploads($data, $existing, $errors);
    if ($errors) {
        json_out(['ok' => false, 'error' => 'Some answers need attention.', 'fields' => $errors], 422);
    }
    $existingFiles = $existing ? (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type='report' AND owner_id = ?", [$id])->fetchColumn() : 0;
    if ($err = check_uploads('files', $existingFiles)) {
        fail($err);
    }
    // Every new report needs a photo of the day's work (handover photos count). Staff can't remove a report's last photo later (act_attachment_delete).
    if (!$existing && !$handover && !array_filter(uploaded_files('files'), fn($f) => str_starts_with(upload_mime($f, UPLOAD_TYPES), 'image/'))) {
        fail('Add at least one photo of today’s work.', 422);
    }
    if ($data['stock']) {
        // Checked against the last count there, or against what the sender found when they took it over (inc/api_inventory.php).
        $prev = previous_handover($data['location'], $data['report_date'], $id);
        $check = stock_check($data, $prev ? with_takeover($prev, $existing ? (int)$existing['user_id'] : (int)$me['id']) : null);
        if ($check) {
            $data['stock_check'] = $check;
        }
    }
    $sum = report_summary($data);
    $json = json_encode($data, JSON_UNESCAPED_UNICODE);

    db()->beginTransaction();
    if ($existing) {
        $set = implode(', ', array_map(fn($k) => "$k = ?", array_keys($sum)));
        q("UPDATE reports SET report_date = ?, $set, data = ?, updated_at = NOW() WHERE id = ?",
            array_merge([$data['report_date']], array_values($sum), [$json, $id]));
        audit('report_update', 'report', $id);
        $ownerId = (int)$existing['user_id'];
    } else {
        $cols = implode(', ', array_keys($sum));
        $qs = implode(', ', array_fill(0, count($sum), '?'));
        q("INSERT INTO reports (user_id, report_date, $cols, data, source, created_at) VALUES (?, ?, $qs, ?, 'app', NOW())",
            array_merge([$me['id'], $data['report_date']], array_values($sum), [$json]));
        $id = (int)db()->lastInsertId();
        $ownerId = $me['id'];
    }
    save_uploads('report', $id, $me['id']);
    foreach ($handover as $field => $type) {
        delete_attachments_of($type, $id); // a new photo replaces the old one
        save_uploads($type, $id, $me['id'], $field);
    }
    link_report_jobs($id, $ownerId, $data);
    db()->commit();
    touch_change();

    $high = in_array($sum['priority'], ['High', 'Urgent'], true);
    if ($existing && $high && !in_array($existing['priority'], ['High', 'Urgent'], true)) {
        notify_managers('report', strtoupper($sum['priority']) . ': ' . $existing['user_name'] . '’s report needs follow-up',
            $sum['location'] . ' · ' . $data['report_date'], 'reports/' . $id, true);
    }
    if (!$existing) {
        $flags = [];
        if ($high) {
            $flags[] = strtoupper($sum['priority']) . ' priority';
        }
        if (str_starts_with($sum['urgent'], 'Yes')) {
            $flags[] = 'urgent request';
        }
        if ($sum['complaint'] !== '' && $sum['complaint'] !== 'No complaint') {
            $flags[] = 'complaint';
        }
        if ($sum['laptops_faulty'] > 0) {
            $flags[] = $sum['laptops_faulty'] . ' faulty laptop(s)';
        }
        if ($pending = count(pending_devices($data))) {
            $flags[] = $pending . ' device(s) not fixed';
        }
        if ($short = (int)($data['stock_check']['short'] ?? 0)) {
            $flags[] = $short . ' item(s) fewer than ' . (isset($data['stock_check']['takeover']) ? 'they found at takeover' : 'the last handover');
        }
        $title = $me['name'] . ' submitted a report' . ($flags ? ' · ' . implode(', ', $flags) : '');
        $body = $sum['location'] . ' · ' . $data['report_date'];
        if (($data['achieved'] ?? '') !== '') {
            $short = mb_substr($data['achieved'], 0, 160);
            $body .= "\nAchieved: " . $short . ($short !== $data['achieved'] ? '…' : '');
        }
        // Email admins only when something needs attention.
        notify_managers('report', $title, $body, 'reports/' . $id, (bool)$flags);
        if ($data['stock'] && $data['location'] !== '') {
            notify_stock_count($data, $me); // the other staff at that school (inc/api_inventory.php)
        }
    }
    json_out(['ok' => true, 'id' => $id, 'user_id' => $ownerId]);
}

function act_report_delete(array $in, array $me): void
{
    require_admin();
    $r = load_report((int)($in['id'] ?? 0), $me);
    db()->beginTransaction();
    delete_attachments_of('report', (int)$r['id']);
    foreach (HANDOVER_PHOTOS as $type) {
        delete_attachments_of($type, (int)$r['id']);
    }
    delete_takeovers_of('report', (int)$r['id']);
    q('UPDATE wallet_txns SET report_id = NULL WHERE report_id = ?', [$r['id']]);
    q('DELETE FROM reports WHERE id = ?', [$r['id']]);
    audit('report_delete', 'report', (int)$r['id'], ['user' => $r['user_name'], 'date' => $r['report_date']]);
    db()->commit();
    touch_change();
    json_out(['ok' => true]);
}

function act_report_issue_toggle(array $in, array $me): void
{
    require_management();
    $id = (int)($in['id'] ?? 0);
    q('UPDATE reports SET issues_closed = ? WHERE id = ?', [!empty($in['closed']) ? 1 : 0, $id]);
    audit(!empty($in['closed']) ? 'issue_close' : 'issue_reopen', 'report', $id);
    touch_change();
    json_out(['ok' => true]);
}

/** Kanban: reports that need follow-up, grouped by issue type. */
function act_issues(array $in, array $me): void
{
    require_management();
    $from = valid_date($in['from'] ?? null) ? $in['from'] : date('Y-m-d', strtotime('-30 days'));
    $params = [$from];
    $closed = !empty($in['closed']) ? '' : 'AND r.issues_closed = 0';
    $rows = q('SELECT ' . REPORT_LIST_COLS . ", r.data FROM reports r JOIN users u ON u.id = r.user_id
               WHERE r.report_date >= ? $closed ORDER BY " . PRIORITY_ORDER . ", r.report_date DESC, r.id DESC", $params)->fetchAll();
    $cols = ['pending' => [], 'laptops' => [], 'people' => [], 'urgent' => []];
    foreach ($rows as $r) {
        $d = json_decode($r['data'], true) ?: [];
        unset($r['data']);
        $base = $r;
        if ($r['finished'] !== '' && $r['finished'] !== 'Yes – completed') {
            $cols['pending'][] = $base + ['note' => $d['pending_reason'] ?? ''];
        }
        $devices = pending_devices($d);
        if ($devices || ((int)$r['laptops_faulty'] > 0 && $r['laptop_resolved'] !== 'Yes – fixed')) {
            $note = $devices ? implode("\n", array_map(fn($x) => (in_array($x['priority'] ?? '', ['High', 'Urgent'], true) ? strtoupper($x['priority']) . ' · ' : '')
                . trim($x['device'] . ' ' . ($x['tag'] ?? '')) . ': ' . implode(', ', (array)($x['faults'] ?? [])) . ' (' . $x['status'] . ')', $devices))
                : ($d['faulty_details'] ?? '');
            $cols['laptops'][] = $base + ['note' => $note];
        }
        $hasComplaint = $r['complaint'] !== '' && $r['complaint'] !== 'No complaint';
        $hasFollow = $r['followup'] !== '' && $r['followup'] !== 'No';
        if ($hasComplaint || $hasFollow) {
            $cols['people'][] = $base + ['note' => $hasComplaint ? ($d['complaint_details'] ?? '') : ($d['followup_details'] ?? ''),
                'tag' => $hasComplaint ? $r['complaint'] : $r['followup']];
        }
        if (str_starts_with($r['urgent'], 'Yes')) {
            $cols['urgent'][] = $base + ['note' => $d['urgent_request'] ?? ''];
        }
    }
    json_out(['ok' => true, 'from' => $from, 'columns' => $cols]);
}

function act_reports_export(array $in, array $me): void
{
    require_management();
    $params = [];
    $where = report_where($in, $me, $params);
    $rows = q("SELECT r.*, u.name AS user_name, u.email AS user_email FROM reports r JOIN users u ON u.id = r.user_id
               WHERE $where ORDER BY r.report_date, r.id", $params);
    $fields = report_fields();
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="work-reports-' . today() . '.csv"');
    $out = fopen('php://output', 'w');
    fwrite($out, "\xEF\xBB\xBF");
    $fields = array_filter($fields, fn($f) => $f['type'] !== 'photo');
    fputcsv($out, array_merge(['Timestamp', 'Email address', 'Full Name'], array_map(fn($f) => $f['label'], array_values($fields)), ['Attachments']));
    while ($r = $rows->fetch()) {
        $d = report_normalize(json_decode($r['data'], true) ?: []);
        $line = [$r['created_at'], $r['user_email'], $r['user_name']];
        foreach ($fields as $id => $f) {
            $v = $d[$id] ?? '';
            if ($f['type'] === 'rows' && ($f['row_label'] ?? '') === 'item') {
                // One line per item: "Servo motors: 6 (2 not working)"
                $v = implode("\n", array_map(fn($x) => ($x['item'] ?? '') . ': ' . ($x['count'] ?? '') . (($x['note'] ?? '') !== '' ? ' (' . $x['note'] . ')' : ''), (array)$v));
            } elseif ($f['type'] === 'rows') {
                // One line per device: "Laptop LAP-014: RAM fault / upgrade; Replaced RAM [Fixed]"
                $v = implode("\n", array_map(fn($x) => trim(($x['device'] ?? '') . ' ' . ($x['tag'] ?? '')) . ': '
                    . implode(', ', (array)($x['faults'] ?? [])) . '; ' . ($x['action'] ?? '') . ' [' . ($x['status'] ?? '') . ']', (array)$v));
            }
            $line[] = csv_safe(is_array($v) ? implode(', ', $v) : (string)$v);
        }
        $line[] = (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type='report' AND owner_id = ?", [$r['id']])->fetchColumn();
        fputcsv($out, $line);
    }
    exit;
}

/** Stop spreadsheet apps from treating exported text as formulas. */
function csv_safe(string $v): string
{
    return ($v !== '' && in_array($v[0], ['=', '+', '-', '@'], true) && !is_numeric($v)) ? "'" . $v : $v;
}
