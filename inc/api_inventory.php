<?php
/*
 * School stock: the laptops and robotics components counted at each school in the daily report's Handover step, and
 * the stock admins record there themselves (a starting count, items delivered or collected: stock_records).
 * Every count stays with its report or record, so a school's stock history is each count, who made it and what changed
 * since the one before. Staff see the schools they're posted to and the ones they're going to today (schools_today():
 * a timetabled class, a lesson, a job due, a clock-in); management sees every school. Staff are told about their
 * schools' stock each working morning, and when someone else counts at one of them.
 */

/** Active schools in the clients directory: [lowercase name => ['id' => client id, 'name' => name]]. */
function stock_school_list(): array
{
    static $list = null;
    if ($list === null) {
        $list = [];
        foreach (q("SELECT id, name FROM clients WHERE type = 'school' AND active = 1 ORDER BY name")->fetchAll() as $c) {
            $list[mb_strtolower($c['name'])] = ['id' => (int)$c['id'], 'name' => $c['name']];
        }
    }
    return $list;
}

/**
 * Schools whose stock this person sees: the ones they're going to today, the ones they're posted to, and for
 * management (unless $mine) every school. Today's come first. [lowercase name => [id, name, posted, today => reasons]].
 */
function stock_schools(array $me, bool $mine = false): array
{
    $all = stock_school_list();
    $out = [];
    foreach (schools_today((int)$me['id']) as $k => $s) {
        if (isset($all[$k])) {
            $out[$k] = $all[$k] + ['posted' => false, 'today' => $s['why']];
        }
    }
    foreach ($me['schools'] ?? [] as $name) {
        $k = mb_strtolower($name);
        if (isset($all[$k])) {
            $out[$k] = ($out[$k] ?? $all[$k] + ['today' => []]);
            $out[$k]['posted'] = true;
        }
    }
    if (!$mine && is_management($me)) {
        foreach ($all as $k => $c) {
            $out[$k] = $out[$k] ?? $c + ['posted' => false, 'today' => []];
        }
    }
    uasort($out, fn($a, $b) => [!$a['today'], !$a['posted'], mb_strtolower($a['name'])] <=> [!$b['today'], !$b['posted'], mb_strtolower($b['name'])]);
    return $out;
}

/**
 * Stock counts at a school, newest first: each with what changed since the count before it ('changes' is null for
 * the first count there) and how many items went down ('short'), and the takeover checks of it ('takeovers').
 * When whoever made a count had taken over the one before, it's compared with what they found then ('takeover').
 * Returns [counts, whether there are older ones].
 */
function stock_counts(string $school, int $limit): array
{
    [$from, $p] = stock_union(['location' => $school]);
    $rows = q("SELECT k.* FROM $from ORDER BY k.report_date DESC, k.created_at DESC, k.id DESC LIMIT " . ($limit + 1), $p)->fetchAll();
    $list = array_map('handover_entry', $rows);
    $taken = takeovers_for($list);
    $out = [];
    foreach (array_slice($list, 0, $limit) as $i => $c) {
        $prev = $list[$i + 1] ?? null;
        if ($prev) {
            foreach ($taken[$prev['source'] . ':' . $prev['id']] ?? [] as $t) {
                if ($t['user_id'] === $c['user_id']) {
                    $prev = ['laptops' => $t['laptops'], 'stock' => $t['stock'],
                        'takeover' => ['id' => $t['id'], 'status' => $t['status'], 'short' => $t['short'], 'date' => $t['date'], 'at' => $t['at']]] + $prev;
                }
            }
        }
        $check = stock_check(['laptops_total' => $c['laptops']['total'], 'stock' => $c['stock']], $prev);
        $out[] = $c + ['changes' => $check['changes'] ?? null, 'short' => $check['short'] ?? 0, 'takeover' => $check['takeover'] ?? null,
            'takeovers' => $taken[$c['source'] . ':' . $c['id']] ?? []];
    }
    return [$out, count($list) > $limit];
}

/** Total components in a count (every item's count added up). */
function stock_total(array $stock): float
{
    return array_sum(array_map(fn($r) => (float)($r['count'] ?? 0), $stock));
}

/** "24 laptops · 58 components (12 items)" */
function stock_count_text(array $c): string
{
    $parts = [];
    if (is_numeric($c['laptops']['total'] ?? '')) {
        $parts[] = (0 + $c['laptops']['total']) . ' laptops';
    }
    $items = array_filter($c['stock'], fn($r) => ($r['item'] ?? '') !== '');
    $parts[] = (0 + stock_total($items)) . ' components (' . count($items) . ' item' . (count($items) === 1 ? '' : 's') . ')';
    return implode(' · ', $parts);
}

/**
 * The schools on someone's stock page, with the last count at each. ?mine=1: only their schools (management too).
 * 'checked': their takeover check of that count ('confirmed' or 'disputed'), if any. 'check_due': they're going there
 * today and haven't checked it yet.
 */
function act_stock_schools(array $in, array $me): void
{
    $items = [];
    foreach (stock_schools($me, !empty($in['mine'])) as $s) {
        $items[] = $s + ['last' => stock_last($s['name'])];
    }
    $mine = [];
    $counts = array_filter(array_map(fn($s) => $s['last'] ? ['source' => $s['last']['source'], 'id' => $s['last']['report_id']] : null, $items));
    foreach (takeovers_for($counts) as $k => $list) {
        foreach ($list as $t) {
            if ($t['user_id'] === (int)$me['id']) {
                $mine[$k] = $t['status'];
            }
        }
    }
    foreach ($items as &$s) {
        $l = $s['last'];
        $s['checked'] = $l ? ($mine[$l['source'] . ':' . $l['report_id']] ?? null) : null;
        $s['check_due'] = $l && $s['today'] && !$s['checked'] && $l['user_id'] !== (int)$me['id'];
    }
    unset($s);
    json_out(['ok' => true, 'items' => $items, 'all' => is_management($me) && empty($in['mine'])]);
}

/**
 * One school's stock: the latest count with its photos, every count before it (who counted, what changed),
 * the items in the order staff count them, and who has counted there.
 */
function act_stock_school(array $in, array $me): void
{
    $c = q("SELECT id, name, type FROM clients WHERE id = ?", [(int)($in['client_id'] ?? 0)])->fetch();
    if (!$c) {
        fail('School not found.', 404);
    }
    if (!can_view_handover($c['name'], $me)) {
        fail('This school\'s stock is open to the staff posted there or going there today.', 403);
    }
    $limit = max(10, min(300, (int)($in['limit'] ?? 40)));
    [$counts, $more] = stock_counts($c['name'], $limit);
    $counts = with_stock_photos($counts);
    // Items in the order staff count them (Settings > Handover stock list), then anything else that was counted.
    $items = [];
    $names = stock_items();
    foreach ($counts as $x) {
        $names = array_merge($names, array_column($x['stock'], 'item'));
    }
    foreach ($names as $name) {
        $k = mb_strtolower(trim((string)$name));
        if ($k !== '' && !isset($items[$k])) {
            $items[$k] = $name;
        }
    }
    $mine = stock_schools($me, true)[mb_strtolower($c['name'])] ?? null;
    $staff = array_values(array_filter(client_staff($c['name']), fn($s) => $s['active']));
    [$from, $p] = stock_union(['location' => $c['name']]);
    $counters = q("SELECT k.user_name AS name, COUNT(*) AS n, MAX(k.report_date) AS last_date FROM $from
        GROUP BY k.user_id, k.user_name ORDER BY last_date DESC", $p)->fetchAll();
    json_out(['ok' => true, 'school' => ['id' => (int)$c['id'], 'name' => $c['name'], 'type' => $c['type']],
        'can_record' => is_admin($me) && $c['type'] === 'school', 'reasons' => STOCK_REASONS,
        'takeover' => takeover_state($counts[0] ?? null, $c['name'], $me),
        'posted' => (bool)($mine['posted'] ?? false), 'today' => $mine['today'] ?? [],
        'staff' => array_map(fn($s) => ['id' => $s['id'], 'name' => $s['name']], $staff),
        'counters' => $counters, 'items' => array_values($items), 'counts' => $counts, 'more' => $more, 'limit' => $limit]);
}

/** The last count at a school, short: for lists (the Clients directory, the School stock page). Null when never counted. */
function stock_last(string $school): ?array
{
    [$counts] = stock_counts($school, 1);
    $c = $counts[0] ?? null;
    return $c ? [
        'report_id' => $c['id'], 'source' => $c['source'], 'reason_label' => $c['reason_label'], 'report_date' => $c['report_date'],
        'user_id' => $c['user_id'], 'user_name' => $c['user_name'], 'laptops' => $c['laptops'], 'components' => 0 + stock_total($c['stock']), 'items' => count($c['stock']),
        'short' => $c['short'], 'changes' => $c['changes'] === null ? null : count($c['changes']),
    ] : null;
}

/**
 * Stock counts one by one, newest first: staff see the counts they sent; management sees everyone's (staff counts and
 * admins' records), by staff member, school, dates, or only the ones with items fewer than the count before. Each count
 * carries what changed since the count before it at that school (worked out when it was saved, as the report and the
 * "Stock short" flag show), and its photos. Also totals for the filters, and the counts by staff member and by school.
 */
function act_stock_counts(array $in, array $me): void
{
    $mgr = is_management($me);
    // What this person may see: their own counts, or every count for management (one person's with ?user_id).
    $scope = ['user_id' => $mgr ? ((int)($in['user_id'] ?? 0) ?: '') : $me['id']];
    $f = $scope + ['location' => str_in($in['school'] ?? '', 190),
        'from' => valid_date($in['from'] ?? null) ? $in['from'] : '', 'to' => valid_date($in['to'] ?? null) ? $in['to'] : '',
        'short' => !empty($in['short']), 'disputed' => !empty($in['disputed'])];
    $limit = max(20, min(500, (int)($in['limit'] ?? 50)));

    [$from, $p] = stock_union($f);
    $rows = q("SELECT k.* FROM $from ORDER BY k.report_date DESC, k.created_at DESC, k.id DESC LIMIT " . ($limit + 1), $p)->fetchAll();
    $more = count($rows) > $limit;
    $rows = array_slice($rows, 0, $limit);
    $schools = stock_school_list();
    $items = [];
    $counts = with_stock_photos(array_map('handover_entry', $rows));
    $taken = takeovers_for($counts);
    foreach ($counts as $i => $c) {
        $r = $rows[$i];
        $check = (json_decode($r['data'], true) ?: [])['stock_check'] ?? null;
        $items[] = $c + [
            'school' => $r['location'], 'client_id' => $schools[mb_strtolower($r['location'])]['id'] ?? null,
            'short' => (int)$r['short'],
            'changes' => $check ? array_values((array)($check['changes'] ?? [])) : null,
            'against' => $check ? ['report_id' => (int)($check['report_id'] ?? 0), 'by' => $check['by'] ?? '', 'date' => $check['date'] ?? ''] : null,
            'takeover' => $check['takeover'] ?? null,
            'takeovers' => $taken[$c['source'] . ':' . $c['id']] ?? [],
        ];
    }

    // A count the next person disputed when they took over.
    $disputed = "EXISTS (SELECT 1 FROM stock_takeovers t WHERE t.count_src = k.src AND t.count_id = k.id AND t.status = 'disputed')";
    $totals = q("SELECT COUNT(*) AS counts, COUNT(DISTINCT k.location) AS schools, COUNT(DISTINCT k.user_id) AS staff,
        COALESCE(SUM(k.short > 0), 0) AS short, COALESCE(SUM($disputed), 0) AS disputed, MAX(k.report_date) AS last_date FROM $from", $p)->fetch();
    $bySchool = q("SELECT k.location AS school, COUNT(*) AS n, COALESCE(SUM(k.short > 0), 0) AS short, MAX(k.report_date) AS last_date
        FROM $from GROUP BY k.location ORDER BY last_date DESC, school", $p)->fetchAll();
    foreach ($bySchool as &$s) {
        $s['client_id'] = $schools[mb_strtolower($s['school'])]['id'] ?? null;
    }
    unset($s);
    $byStaff = $mgr ? q("SELECT k.user_id AS id, k.user_name AS name, MAX(k.user_active) AS active, COUNT(*) AS n, COUNT(DISTINCT k.location) AS schools,
        COALESCE(SUM(k.short > 0), 0) AS short, COALESCE(SUM($disputed), 0) AS disputed, MAX(k.report_date) AS last_date FROM $from
        GROUP BY k.user_id, k.user_name ORDER BY last_date DESC, name", $p)->fetchAll() : [];

    // What the filters offer: the schools counted at (and for management, who has counted), whatever else is picked.
    [$sf, $sp] = stock_union($scope);
    $optSchools = q("SELECT DISTINCT k.location FROM $sf ORDER BY k.location", $sp)->fetchAll(PDO::FETCH_COLUMN);
    [$af, $ap] = stock_union([]);
    $optStaff = $mgr ? q("SELECT DISTINCT k.user_id, k.user_name FROM $af ORDER BY k.user_name", $ap)->fetchAll() : [];

    json_out(['ok' => true, 'all' => $mgr, 'items' => $items, 'more' => $more, 'limit' => $limit,
        'totals' => array_map(fn($v) => is_numeric($v) ? (int)$v : $v, $totals), 'by_school' => $bySchool, 'by_staff' => $byStaff,
        'options' => ['schools' => $optSchools, 'staff' => array_map(fn($s) => [(int)$s['user_id'], $s['user_name']], $optStaff)]]);
}

/**
 * Admin: record the stock at a school without a report: a starting count, items delivered or collected, a stock check
 * or a correction. It's a full count, like the Handover step: the form starts from the last count and the admin changes
 * what's different. It becomes the count the next staff report there is checked against, and the staff posted there or
 * going there today are told.
 */
function act_stock_record_save(array $in, array $me): void
{
    require_admin();
    $c = q("SELECT id, name FROM clients WHERE id = ? AND type = 'school'", [(int)($in['client_id'] ?? 0)])->fetch();
    if (!$c) {
        fail('School not found.', 404);
    }
    $errors = [];
    $date = (string)($in['date'] ?? '');
    if (!valid_date($date)) {
        $errors['date'] = 'Pick the date.';
    } elseif ($date > today()) {
        $errors['date'] = 'The date can’t be in the future.';
    }
    $reason = (string)($in['reason'] ?? '');
    if (!isset(STOCK_REASONS[$reason])) {
        $errors['reason'] = 'Pick what this is.';
    }
    $whole = fn(string $v): bool => preg_match('/^\d{1,6}$/', $v) === 1;
    $laptops = [];
    foreach (['laptops_total', 'laptops_ok', 'laptops_faulty'] as $k) {
        $v = trim((string)($in[$k] ?? ''));
        if ($v !== '' && !$whole($v)) {
            $errors[$k] = 'Enter a whole number.';
        }
        $laptops[$k] = $v !== '' && $whole($v) ? (int)$v : '';
    }
    ['laptops_total' => $lt, 'laptops_ok' => $lo, 'laptops_faulty' => $lf] = $laptops;
    if ($lt === '' && ($lo !== '' || $lf !== '')) {
        $errors['laptops_total'] = 'Enter the total too.';
    } elseif ($lt !== '' && $lo !== '' && $lf !== '' && $lo + $lf !== $lt) {
        $errors['laptops_ok'] = 'Working and faulty add up to ' . ($lo + $lf) . ", not $lt.";
    } elseif ($lt !== '' && (($lo !== '' && $lo > $lt) || ($lf !== '' && $lf > $lt))) {
        $errors['laptops_ok'] = 'That’s more than the total.';
    }
    // Every item with a number. A blank means there are none at the school.
    $stock = [];
    $seen = [];
    foreach ((array)($in['stock'] ?? []) as $row) {
        $row = is_array($row) ? $row : [];
        $item = str_in($row['item'] ?? '', 120);
        $n = trim((string)($row['count'] ?? ''));
        if ($n === '') {
            continue;
        }
        $k = mb_strtolower($item);
        if ($item === '') {
            $errors['stock'] = 'Name every item you entered a number for.';
        } elseif (!$whole($n)) {
            $errors['stock'] = "Enter a whole number for $item.";
        } elseif (isset($seen[$k])) {
            $errors['stock'] = "$item is listed twice.";
        } else {
            $seen[$k] = true;
            $stock[] = ['item' => $item, 'count' => (int)$n, 'note' => ''];
        }
    }
    if (!$stock && $lt === '' && !isset($errors['stock'])) {
        $errors['stock'] = 'Enter at least one number.';
    }
    if ($errors) {
        json_out(['ok' => false, 'error' => 'Some answers need attention.', 'fields' => $errors], 422);
    }
    if ($err = check_uploads('files')) {
        fail($err);
    }
    foreach (uploaded_files('files') as $f) {
        if (!str_starts_with(upload_mime($f, UPLOAD_TYPES), 'image/')) {
            fail('Add photos only, not documents.');
        }
    }
    $data = $laptops + ['stock' => $stock, 'reason' => $reason, 'note' => str_in($in['note'] ?? '', 1000)];
    $check = stock_check($data, previous_handover($c['name'], $date));
    if ($check) {
        $data['stock_check'] = $check;
    }
    db()->beginTransaction();
    q('INSERT INTO stock_records (client_id, school, user_id, count_date, reason, data, short, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())',
        [$c['id'], $c['name'], $me['id'], $date, $reason, json_encode($data, JSON_UNESCAPED_UNICODE), (int)($check['short'] ?? 0)]);
    $id = (int)db()->lastInsertId();
    save_uploads('stock', $id, $me['id']);
    audit('stock_record', 'client', (int)$c['id'], ['record' => $id, 'reason' => $reason, 'date' => $date]);
    db()->commit();
    touch_change();
    notify_stock_count($data + ['location' => $c['name']], $me);
    json_out(['ok' => true, 'id' => $id]);
}

/** Admin: take back a stock record made by mistake, with its photos. Counts made after it keep what they were checked against. */
function act_stock_record_delete(array $in, array $me): void
{
    require_admin();
    $r = q('SELECT id, client_id, school, count_date, reason FROM stock_records WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
    if (!$r) {
        fail('That stock record is already gone.', 404);
    }
    db()->beginTransaction();
    delete_attachments_of('stock', (int)$r['id']);
    delete_takeovers_of('admin', (int)$r['id']);
    q('DELETE FROM stock_records WHERE id = ?', [$r['id']]);
    audit('stock_record_delete', 'client', (int)$r['client_id'], ['record' => (int)$r['id'], 'school' => $r['school'], 'date' => $r['count_date'], 'reason' => $r['reason']]);
    db()->commit();
    touch_change();
    json_out(['ok' => true]);
}

/* ------------------------------------------------------------------ takeover */
/*
 * Taking over a school: when staff arrive, they check the last count left there (a report's Handover step or an
 * admin's record) against what they find, and confirm it or say what's different, with a photo. Anything already
 * missing is then on that handover, not on them: their own count before they leave is checked against what they found.
 */

/** The latest count at a school (a stock_union() row as handover_entry() gives it), or null when it was never counted. */
function stock_latest(string $school): ?array
{
    [$from, $p] = stock_union(['location' => $school]);
    $r = q("SELECT k.* FROM $from ORDER BY k.report_date DESC, k.created_at DESC, k.id DESC LIMIT 1", $p)->fetch();
    return $r ? handover_entry($r) : null;
}

/** One count by where it was made ('report' or 'admin') and its id, with its school. Null when it's gone. */
function stock_count_get(string $src, int $id): ?array
{
    $r = $src === 'admin'
        ? q("SELECT 'admin' AS src, s.id, s.user_id, u.name AS user_name, s.count_date AS report_date, s.created_at, s.data, s.school AS location
            FROM stock_records s JOIN users u ON u.id = s.user_id WHERE s.id = ?", [$id])->fetch()
        : q("SELECT 'report' AS src, r.id, r.user_id, u.name AS user_name, r.report_date, r.created_at, r.data, r.location
            FROM reports r JOIN users u ON u.id = r.user_id WHERE r.id = ? AND " . HANDOVER_HAS_STOCK, [$id])->fetch();
    return $r ? handover_entry($r) + ['school' => $r['location']] : null;
}

/** A stock_takeovers row (with the taker's name as user_name) as the pages show it. */
function takeover_entry(array $t): array
{
    $d = json_decode($t['data'], true) ?: [];
    return [
        'id' => (int)$t['id'], 'user_id' => (int)$t['user_id'], 'user_name' => $t['user_name'],
        'count_src' => $t['count_src'], 'count_id' => (int)$t['count_id'], 'status' => $t['status'], 'short' => (int)$t['short'],
        'date' => $t['takeover_date'], 'at' => $t['updated_at'] ?: $t['created_at'],
        'laptops' => ['total' => $d['laptops_total'] ?? '', 'ok' => $d['laptops_ok'] ?? '', 'faulty' => $d['laptops_faulty'] ?? ''],
        'stock' => array_values((array)($d['stock'] ?? [])),
        'changes' => array_values((array)($d['changes'] ?? [])), 'note' => $d['note'] ?? '',
    ];
}

/** Takeovers of these counts, oldest first, with their photos: ['report:12' or 'admin:3' => [takeover, ...]]. */
function takeovers_for(array $counts): array
{
    $ids = ['report' => [], 'admin' => []];
    foreach ($counts as $c) {
        $ids[($c['source'] ?? 'report') === 'admin' ? 'admin' : 'report'][] = (int)$c['id'];
    }
    $w = [];
    $p = [];
    foreach ($ids as $src => $list) {
        if ($list) {
            $w[] = '(t.count_src = ? AND t.count_id IN (' . implode(',', array_fill(0, count($list), '?')) . '))';
            array_push($p, $src, ...$list);
        }
    }
    if (!$w) {
        return [];
    }
    $rows = q('SELECT t.*, u.name AS user_name FROM stock_takeovers t JOIN users u ON u.id = t.user_id WHERE ' . implode(' OR ', $w)
        . ' ORDER BY t.created_at, t.id', $p)->fetchAll();
    $photos = attachments_for('takeover', array_column($rows, 'id'));
    $out = [];
    foreach ($rows as $t) {
        $out[$t['count_src'] . ':' . $t['count_id']][] = takeover_entry($t) + ['photos' => $photos[(int)$t['id']] ?? []];
    }
    return $out;
}

/** Someone's takeover of a count, with its photos, or null. */
function takeover_of(int $userId, array $count): ?array
{
    $t = q('SELECT t.*, u.name AS user_name FROM stock_takeovers t JOIN users u ON u.id = t.user_id
        WHERE t.user_id = ? AND t.count_src = ? AND t.count_id = ?', [$userId, $count['source'] ?? 'report', (int)$count['id']])->fetch();
    return $t ? takeover_entry($t) + ['photos' => attachments_for('takeover', [(int)$t['id']])[(int)$t['id']] ?? []] : null;
}

/**
 * Whether this person can check the latest count at a school, and their check of it so far. Anyone who may see the
 * school's stock can, except whoever made that count; they can change their check on the day they made it, within two
 * hours, or while an admin has reopened it to them (inc/edit_lock.php).
 * Returns ['can' => bool, 'mine' => takeover or null, 'lock' => edit_lock_info() of it or null, 'count' => ['source', 'id'] or null].
 */
function takeover_state(?array $latest, string $school, array $me): array
{
    if (!$latest || (int)$latest['user_id'] === (int)$me['id'] || !can_view_handover($school, $me)) {
        return ['can' => false, 'mine' => null, 'lock' => null, 'count' => null];
    }
    $mine = takeover_of((int)$me['id'], $latest);
    $lock = $mine ? edit_lock_for('takeover', (int)$mine['id'], $me) : null;
    $can = !$mine || !empty($lock['open_until']) || ($mine['date'] === today() && !$lock['locked']);
    return ['can' => $can, 'mine' => $mine, 'lock' => $lock, 'count' => ['source' => $latest['source'], 'id' => $latest['id']]];
}

/**
 * The count a report is checked against, as its sender found it: when they took over that count, its numbers are what
 * they found on arrival, so what was already missing stays on that handover. 'takeover' says so.
 */
function with_takeover(array $prev, int $userId): array
{
    $t = takeover_of($userId, $prev);
    if (!$t) {
        return $prev;
    }
    return ['laptops' => $t['laptops'], 'stock' => $t['stock'],
        'takeover' => ['id' => $t['id'], 'status' => $t['status'], 'short' => $t['short'], 'date' => $t['date'], 'at' => $t['at']]] + $prev;
}

/** "Servo motors: 6 counted, 4 found" for each item that was different. */
function takeover_lines(array $changes): string
{
    return implode("\n", array_map(fn($c) => $c['item'] . ': ' . $c['before'] . ' counted, ' . $c['now'] . ' found', $changes));
}

/**
 * Take over a school: check the latest count there against what you find. Every item on that count (and the laptops,
 * when it has them) needs the number found, 0 if none. All the same: confirmed, with a tick. Anything different:
 * disputed, with a photo of what's there. Managers hear about a dispute (by email when items are missing), and so does
 * whoever made the count; they hear when it's confirmed too. It can be changed on the day.
 */
function act_stock_takeover_save(array $in, array $me): void
{
    $src = ($in['count_src'] ?? '') === 'admin' ? 'admin' : 'report';
    $count = stock_count_get($src, (int)($in['count_id'] ?? 0));
    if (!$count) {
        fail('That count is no longer there. Reload the page.', 404);
    }
    $school = $count['school'];
    if (!can_view_handover($school, $me)) {
        fail('Only staff posted to this school or going there today can take over its stock.', 403);
    }
    if ($count['user_id'] === (int)$me['id']) {
        fail('This is your own count, so there’s nothing to take over.');
    }
    $latest = stock_latest($school);
    if (!$latest || $latest['source'] !== $src || $latest['id'] !== $count['id']) {
        fail('A newer count has been made at this school. Reload the page and check that one.', 409);
    }
    $old = q('SELECT id, takeover_date, status, data FROM stock_takeovers WHERE user_id = ? AND count_src = ? AND count_id = ?',
        [$me['id'], $src, $count['id']])->fetch();
    // A check can be changed on the day, until the edit lock, unless an admin has reopened it (inc/edit_lock.php).
    if ($old && !edit_reopened_until('takeover', (int)$old['id'], (int)$me['id'])) {
        require_unlocked('takeover', (int)$old['id'], $me);
        if ($old['takeover_date'] !== today()) {
            fail('You checked this count on ' . date('D j M', strtotime($old['takeover_date'])) . '. A check can only be changed on the day.', 409);
        }
    }

    $errors = [];
    $whole = fn(string $v): bool => preg_match('/^\d{1,6}$/', $v) === 1;
    $found = [];
    foreach (['laptops_total', 'laptops_ok', 'laptops_faulty'] as $k) {
        $v = trim((string)($in[$k] ?? ''));
        if ($v !== '' && !$whole($v)) {
            $errors[$k] = 'Enter a whole number.';
        }
        $found[$k] = $v !== '' && $whole($v) ? (int)$v : '';
    }
    ['laptops_total' => $lt, 'laptops_ok' => $lo, 'laptops_faulty' => $lf] = $found;
    if (is_numeric($count['laptops']['total']) && $lt === '' && !isset($errors['laptops_total'])) {
        $errors['laptops_total'] = 'Count the laptops (0 if there are none).';
    } elseif ($lt === '' && ($lo !== '' || $lf !== '')) {
        $errors['laptops_total'] = 'Enter the total too.';
    } elseif ($lt !== '' && $lo !== '' && $lf !== '' && $lo + $lf !== $lt) {
        $errors['laptops_ok'] = 'Working and faulty add up to ' . ($lo + $lf) . ", not $lt.";
    }
    // Every item on the count, with the number found.
    $rows = [];
    foreach ((array)($in['stock'] ?? []) as $row) {
        $row = is_array($row) ? $row : [];
        $item = str_in($row['item'] ?? '', 120);
        $n = trim((string)($row['count'] ?? ''));
        $k = mb_strtolower($item);
        if ($item === '' || isset($rows[$k])) {
            continue;
        }
        if ($n !== '' && !$whole($n)) {
            $errors['stock'] = "$item: enter a whole number.";
            break;
        }
        if ($n !== '') {
            $rows[$k] = ['item' => $item, 'count' => (int)$n, 'note' => ''];
        }
    }
    foreach ($count['stock'] as $r) {
        $k = mb_strtolower(trim((string)($r['item'] ?? '')));
        if ($k !== '' && !isset($rows[$k]) && !isset($errors['stock'])) {
            $errors['stock'] = trim((string)$r['item']) . ': enter how many you found (0 if there are none).';
        }
    }
    $data = $found + ['stock' => array_values($rows)];
    $check = stock_check($data, $count);
    $changes = $check['changes'];
    $short = $check['short'];
    $status = $changes ? 'disputed' : 'confirmed';
    if (!$changes && empty($in['checked']) && !$errors) {
        $errors['checked'] = 'Tick to confirm you counted it all and it matches.';
    }
    if ($errors) {
        json_out(['ok' => false, 'error' => 'Some answers need attention.', 'fields' => $errors], 422);
    }
    $had = $old ? (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type = 'takeover' AND owner_id = ?", [$old['id']])->fetchColumn() : 0;
    if ($err = check_uploads('files', $had)) {
        fail($err);
    }
    foreach (uploaded_files('files') as $f) {
        if (!str_starts_with(upload_mime($f, UPLOAD_TYPES), 'image/')) {
            fail('Add photos only, not documents.');
        }
    }
    if ($changes && !$had && !uploaded_files('files')) {
        json_out(['ok' => false, 'error' => 'Take a photo of what you found.', 'fields' => ['files' => 'Take a photo of what you found, so the difference can be seen.']], 422);
    }

    $data += ['note' => str_in($in['note'] ?? '', 1000), 'changes' => $changes];
    $json = json_encode($data, JSON_UNESCAPED_UNICODE);
    $clientId = stock_school_list()[mb_strtolower($school)]['id'] ?? null;
    db()->beginTransaction();
    if ($old) {
        $id = (int)$old['id'];
        q('UPDATE stock_takeovers SET status = ?, data = ?, short = ?, updated_at = NOW() WHERE id = ?', [$status, $json, $short, $id]);
    } else {
        q('INSERT INTO stock_takeovers (client_id, school, user_id, count_src, count_id, count_by, status, data, short, takeover_date, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())', [$clientId, $school, $me['id'], $src, $count['id'], $count['user_id'], $status, $json, $short, today()]);
        $id = (int)db()->lastInsertId();
    }
    save_uploads('takeover', $id, $me['id']);
    audit('stock_takeover', 'client', $clientId, ['takeover' => $id, 'count' => "$src:{$count['id']}", 'status' => $status, 'short' => $short]);
    db()->commit();
    touch_change();

    // Tell managers and whoever made the count; not again when a check is saved again unchanged.
    $before = $old ? (array)((json_decode($old['data'], true) ?: [])['changes'] ?? []) : null;
    if ($before === null || $before != $changes) {
        $link = $clientId ? 'stock/' . $clientId : 'stock';
        $whose = $count['user_name'] . '’s ' . ($src === 'admin' ? 'record' : 'count') . ' on ' . date('D j M', strtotime($count['report_date']));
        $note = $data['note'] !== '' ? "\nNote: " . $data['note'] : '';
        $up = count($changes) - $short;
        $diff = ($short ? "$short item" . ($short === 1 ? '' : 's') . ' fewer' : '') . ($short && $up ? ', ' : '') . ($up ? "$up more" : '');
        $notifyCounter = $src === 'report' && (int)q("SELECT COUNT(*) FROM users WHERE id = ? AND active = 1 AND role NOT IN ('"
            . implode("','", MANAGEMENT_ROLES) . "')", [$count['user_id']])->fetchColumn();
        if ($changes) {
            notify_managers('stock', $me['name'] . ' took over ' . $school . ': ' . $diff . ' than ' . $whose,
                takeover_lines($changes) . $note, $link, $short > 0, (int)$me['id']);
            if ($notifyCounter) {
                notify([$count['user_id']], 'stock', $me['name'] . ' found ' . $diff . ' than your handover at ' . $school,
                    takeover_lines($changes) . $note . "\nIf you know where they are, tell your manager.", $link, false);
            }
        } else {
            if ($before) {
                notify_managers('stock', $me['name'] . ' corrected their takeover at ' . $school . ': it now matches ' . $whose, '', $link, false, (int)$me['id']);
            }
            if ($notifyCounter) {
                notify([$count['user_id']], 'stock', $me['name'] . ' took over at ' . $school . ' and confirmed your handover', 'Everything you left was there.', $link, false);
            }
        }
    }
    json_out(['ok' => true, 'id' => $id, 'status' => $status, 'short' => $short]);
}

/** A count is deleted (a report or an admin's record): its takeovers go too, with their photos. */
function delete_takeovers_of(string $src, int $countId): void
{
    foreach (q('SELECT id FROM stock_takeovers WHERE count_src = ? AND count_id = ?', [$src, $countId])->fetchAll(PDO::FETCH_COLUMN) as $id) {
        delete_attachments_of('takeover', (int)$id);
    }
    q('DELETE FROM stock_takeovers WHERE count_src = ? AND count_id = ?', [$src, $countId]);
}

/** Staff going to a school today by the timetable or a job order or task due there. */
function stock_people_today(string $school): array
{
    $t = today();
    return array_map('intval', q("SELECT teacher_id FROM timetable_slots WHERE school = ? AND day = ? AND active = 1 AND teacher_id IS NOT NULL
        UNION SELECT a.user_id FROM jobs j JOIN clients c ON c.id = j.client_id AND c.name = ?
            JOIN job_assignees a ON a.job_id = j.id AND a.removed_at IS NULL WHERE j.status IN ('open','in_progress','returned') AND j.due_date = ?
        UNION SELECT a.user_id FROM job_tasks x JOIN job_task_assignees a ON a.task_id = x.id JOIN jobs j ON j.id = x.job_id
            JOIN clients c ON c.id = j.client_id AND c.name = ? WHERE x.status = 'open' AND x.due_date = ? AND j.status IN ('open','in_progress','returned')",
        [$school, (int)date('N'), $school, $t, $school, $t])->fetchAll(PDO::FETCH_COLUMN));
}

/**
 * A new stock count: tell the other staff posted at that school, or going there today, so they know what was left.
 * Management already hears about it with the report (with "Stock short" when items went down).
 */
function notify_stock_count(array $data, array $me): void
{
    $school = stock_school_list()[mb_strtolower($data['location'])] ?? null;
    if (!$school) {
        return;
    }
    $ids = array_diff(array_unique(array_merge(array_keys(client_staff($school['name'])), stock_people_today($school['name']))), [$me['id']]);
    if (!$ids) {
        return;
    }
    $in = implode(',', array_map('intval', $ids));
    $ids = q("SELECT id FROM users WHERE id IN ($in) AND active = 1 AND role NOT IN ('" . implode("','", MANAGEMENT_ROLES) . "') AND " . not_on_leave_sql())
        ->fetchAll(PDO::FETCH_COLUMN);
    $short = (int)($data['stock_check']['short'] ?? 0);
    $what = isset(STOCK_REASONS[$data['reason'] ?? '']) ? ' recorded the stock at ' . $school['name'] . ' (' . lcfirst(STOCK_REASONS[$data['reason']]) . ')'
        : ' counted the stock at ' . $school['name'];
    notify($ids, 'stock', $me['name'] . $what . ($short ? " · $short item" . ($short === 1 ? '' : 's') . ' fewer than before' : ''),
        stock_count_text(['laptops' => ['total' => $data['laptops_total'] ?? ''], 'stock' => (array)$data['stock']]) . '. Open it to see what was left and the photos.',
        'stock/' . $school['id'], false);
}

/**
 * Each working morning (with the reminders): every staff member hears what was last counted at the schools they're
 * going to today and the ones they're posted to, so they can check it when they arrive. One notice per person.
 */
function stock_morning_notices(): int
{
    if (!in_array((int)date('N'), work_days(), true)) {
        return 0;
    }
    $n = 0;
    foreach (q('SELECT id, name, role, schools FROM users WHERE active = 1 AND ' . not_on_leave_sql() . ' ORDER BY id')->fetchAll() as $u) {
        $schools = stock_schools(['id' => (int)$u['id'], 'role' => $u['role'], 'schools' => user_schools($u)], true);
        if (!$schools) {
            continue;
        }
        $lines = [];
        foreach ($schools as $s) {
            [$counts] = stock_counts($s['name'], 1);
            $c = $counts[0] ?? null;
            $lines[] = $s['name'] . ($s['today'] ? ', ' . lcfirst($s['today'][0]) : '') . ': '
                . ($c ? stock_count_text($c) . ', counted by ' . $c['user_name'] . ' on ' . date('D j M', strtotime($c['report_date']))
                    . ($c['short'] ? '. ' . $c['short'] . ' fewer than the count before' : '')
                    : 'no count yet');
        }
        $first = reset($schools);
        $title = count($schools) === 1 ? 'Stock at ' . $first['name'] . ': check it when you get there'
            : 'Stock at your ' . count($schools) . ' schools today';
        notify([(int)$u['id']], 'stock', $title, implode("\n", $lines)
            . "\nWhen you arrive, check it and confirm the takeover on the School stock page. Count it again in your report before you leave.",
            count($schools) === 1 ? 'stock/' . $first['id'] : 'stock', false);
        $n++;
    }
    return $n;
}
