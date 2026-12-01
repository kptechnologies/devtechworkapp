<?php
/*
 * School stock: the laptops and robotics components counted at each school in the daily report's Handover step.
 * Every count stays with its report, so a school's stock history is each count, who made it and what changed since
 * the one before. Staff see the schools they're posted to and the ones they're going to today (schools_today():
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
 * the first count there) and how many items went down ('short'). Returns [counts, whether there are older ones].
 */
function stock_counts(string $school, int $limit): array
{
    $rows = q('SELECT ' . HANDOVER_COLS . ' WHERE r.location = ? AND ' . HANDOVER_HAS_STOCK . '
        ORDER BY r.report_date DESC, r.created_at DESC, r.id DESC LIMIT ' . ($limit + 1), [$school])->fetchAll();
    $list = array_map('handover_entry', $rows);
    $out = [];
    foreach (array_slice($list, 0, $limit) as $i => $c) {
        $check = stock_check(['laptops_total' => $c['laptops']['total'], 'stock' => $c['stock']], $list[$i + 1] ?? null);
        $out[] = $c + ['changes' => $check['changes'] ?? null, 'short' => $check['short'] ?? 0];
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

/** The schools on someone's stock page, with the last count at each. ?mine=1: only their schools (management too). */
function act_stock_schools(array $in, array $me): void
{
    $items = [];
    foreach (stock_schools($me, !empty($in['mine'])) as $s) {
        [$counts] = stock_counts($s['name'], 1);
        $last = $counts[0] ?? null;
        $items[] = $s + ['last' => $last ? [
            'report_id' => $last['id'], 'report_date' => $last['report_date'], 'user_name' => $last['user_name'],
            'laptops' => $last['laptops'], 'components' => 0 + stock_total($last['stock']), 'items' => count($last['stock']),
            'short' => $last['short'], 'changes' => $last['changes'] === null ? null : count($last['changes']),
        ] : null];
    }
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
    $photos = handover_photos(array_column($counts, 'id'));
    foreach ($counts as &$x) {
        $x['photos'] = $photos[$x['id']] ?? (object)[];
    }
    unset($x);
    // Items in the order staff count them (Settings > Handover stock list), then anything else that was counted.
    $items = [];
    foreach (array_merge(stock_items(), ...array_map(fn($x) => array_column($x['stock'], 'item'), $counts ?: [[]])) as $name) {
        $k = mb_strtolower(trim((string)$name));
        if ($k !== '' && !isset($items[$k])) {
            $items[$k] = $name;
        }
    }
    $mine = stock_schools($me, true)[mb_strtolower($c['name'])] ?? null;
    $staff = array_values(array_filter(client_staff($c['name']), fn($s) => $s['active']));
    $counters = q('SELECT u.name, COUNT(*) AS n, MAX(r.report_date) AS last_date FROM reports r JOIN users u ON u.id = r.user_id
        WHERE r.location = ? AND ' . HANDOVER_HAS_STOCK . ' GROUP BY u.id, u.name ORDER BY last_date DESC', [$c['name']])->fetchAll();
    json_out(['ok' => true, 'school' => ['id' => (int)$c['id'], 'name' => $c['name']],
        'posted' => (bool)($mine['posted'] ?? false), 'today' => $mine['today'] ?? [],
        'staff' => array_map(fn($s) => ['id' => $s['id'], 'name' => $s['name']], $staff),
        'counters' => $counters, 'items' => array_values($items), 'counts' => $counts, 'more' => $more, 'limit' => $limit]);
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
    notify($ids, 'stock', $me['name'] . ' counted the stock at ' . $school['name'] . ($short ? " · $short item" . ($short === 1 ? '' : 's') . ' fewer than before' : ''),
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
        notify([(int)$u['id']], 'stock', $title, implode("\n", $lines) . "\nCount it again in your report before you leave.",
            count($schools) === 1 ? 'stock/' . $first['id'] : 'stock', false);
        $n++;
    }
    return $n;
}
