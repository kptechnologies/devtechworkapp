<?php
/* Daily work reports */

const REPORT_LIST_COLS = 'r.id, r.user_id, u.name AS user_name, r.report_date, r.location, r.work_type, r.finished, r.lesson,
    r.classes_taught, r.laptops_total, r.laptops_faulty, r.laptop_resolved, r.complaint, r.followup, r.urgent, r.installation,
    r.issues_closed, r.priority, r.source, r.created_at, r.updated_at';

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
    $deadline = (string)(pay_rules()['report_deadline'] ?? '');
    foreach ($rows as &$r) {
        $r['data'] = report_normalize(json_decode($r['data'], true) ?: []);
        $r['attachments'] = $files[(int)$r['id']] ?? [];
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
    $r['expenses'] = q("SELECT id, category, amount, status, txn_date FROM wallet_txns WHERE report_id = ? ORDER BY id", [$r['id']])->fetchAll();
    json_out(['ok' => true, 'report' => $r]);
}

function act_report_save(array $in, array $me): void
{
    $id = (int)($in['id'] ?? 0);
    $existing = $id ? load_report($id, $me) : null;
    $legacy = $existing && trim((string)($existing['data']['work_done'] ?? '')) === '';
    [$data, $errors] = clean_report((array)($in['data'] ?? []), $legacy);
    if ($errors) {
        json_out(['ok' => false, 'error' => 'Some answers need attention.', 'fields' => $errors], 422);
    }
    $existingFiles = $existing ? (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type='report' AND owner_id = ?", [$id])->fetchColumn() : 0;
    if ($err = check_uploads('files', $existingFiles)) {
        fail($err);
    }
    // Every new report needs a photo of the day's work. Staff can't remove a report's last photo later (act_attachment_delete).
    if (!$existing && !array_filter(uploaded_files('files'), fn($f) => str_starts_with(upload_mime($f, UPLOAD_TYPES), 'image/'))) {
        fail('Add at least one photo of today’s work.', 422);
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
        $title = $me['name'] . ' submitted a report' . ($flags ? ' · ' . implode(', ', $flags) : '');
        $body = $sum['location'] . ' · ' . $data['report_date'];
        if (($data['achieved'] ?? '') !== '') {
            $short = mb_substr($data['achieved'], 0, 160);
            $body .= "\nAchieved: " . $short . ($short !== $data['achieved'] ? '…' : '');
        }
        // Email admins only when something needs attention.
        notify_managers('report', $title, $body, 'reports/' . $id, (bool)$flags);
    }
    json_out(['ok' => true, 'id' => $id, 'user_id' => $ownerId]);
}

function act_report_delete(array $in, array $me): void
{
    require_admin();
    $r = load_report((int)($in['id'] ?? 0), $me);
    db()->beginTransaction();
    delete_attachments_of('report', (int)$r['id']);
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
    fputcsv($out, array_merge(['Timestamp', 'Email address', 'Full Name'], array_map(fn($f) => $f['label'], array_values($fields)), ['Attachments']));
    while ($r = $rows->fetch()) {
        $d = report_normalize(json_decode($r['data'], true) ?: []);
        $line = [$r['created_at'], $r['user_email'], $r['user_name']];
        foreach ($fields as $id => $f) {
            $v = $d[$id] ?? '';
            if ($f['type'] === 'rows') {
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
