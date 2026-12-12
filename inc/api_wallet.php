<?php
/* Wallet: payments, expenses, adjustments, reviews and funding requests */

const TXN_COLS = 'w.id, w.user_id, u.name AS user_name, w.kind, w.category, w.amount, w.effect, w.description, w.route, w.txn_date,
    w.status, w.review_note, w.staff_reply, w.reviewed_at, w.request_id, w.report_id, w.source, w.created_at, w.updated_at,
    w.job_id, w.job_outcome, w.proof_note, jb.title AS job_title, jb.status AS job_status,
    c.name AS created_by_name, rv.name AS reviewed_by_name';
const TXN_JOINS = 'FROM wallet_txns w JOIN users u ON u.id = w.user_id
    LEFT JOIN users c ON c.id = w.created_by LEFT JOIN users rv ON rv.id = w.reviewed_by LEFT JOIN jobs jb ON jb.id = w.job_id';

/** How a trip or purchase for a job order ended, as staff report it with the expense. */
const JOB_OUTCOMES = ['done' => 'Job finished', 'progress' => 'Work done, job not finished yet', 'none' => 'No work done'];

/** Staff with no open job order can't spend or ask for money: they must get an admin to assign them one first. */
const NO_JOB_MSG = 'Every expense and request for money must be charged to a job order, and you have no open job order assigned. Contact your admin to assign you one first.';

/** Refuses with NO_JOB_MSG when the staff member has no open job order to charge money to. */
function require_open_job(int $uid): void
{
    $has = q("SELECT 1 FROM jobs j WHERE j.status NOT IN ('done','cancelled') AND (j.created_by = ?
        OR EXISTS (SELECT 1 FROM job_assignees a WHERE a.job_id = j.id AND a.user_id = ? AND a.removed_at IS NULL)) LIMIT 1", [$uid, $uid])->fetchColumn();
    if (!$has) {
        fail(NO_JOB_MSG, 422);
    }
}

/**
 * The job order money is being spent on: one the staff member is on or logged. A newly linked job must still be open;
 * an expense already linked keeps its job whatever happens to the job. Admins can link any job.
 */
function spend_job(int $jobId, int $ownerId, array $me, ?int $keepId = null): array
{
    $j = q('SELECT id, title, status, created_by FROM jobs WHERE id = ?', [$jobId])->fetch();
    if (!$j) {
        fail('That job order no longer exists. Pick another.');
    }
    if ($jobId === $keepId) {
        return $j;
    }
    $on = (int)$j['created_by'] === $ownerId
        || q('SELECT 1 FROM job_assignees WHERE job_id = ? AND user_id = ? AND removed_at IS NULL', [$jobId, $ownerId])->fetchColumn();
    if (!$on && !is_admin($me)) {
        json_out(['ok' => false, 'error' => 'You can only spend on a job order you are assigned to.', 'fields' => ['job_id' => 'Pick one of your job orders.']], 422);
    }
    if (in_array($j['status'], ['done', 'cancelled'], true) && !is_admin($me)) {
        json_out(['ok' => false, 'error' => 'That job order is closed, so no more money can be spent on it.', 'fields' => ['job_id' => 'This job is closed.']], 422);
    }
    return $j;
}

/** Proof of work sent with an expense or funding request: what was achieved, and photos or screenshots of it (upload field 'proof'). */
function proof_input(array $in, string $ownerType, int $ownerId, array &$errors): string
{
    $note = str_in($in['proof_note'] ?? '', 3000);
    if ($note === '') {
        $errors['proof_note'] = 'Say what work you have done so far.';
    }
    $have = $ownerId ? (int)q('SELECT COUNT(*) FROM attachments WHERE owner_type = ? AND owner_id = ?', [$ownerType, $ownerId])->fetchColumn() : 0;
    if (!$have && !count(uploaded_files('proof'))) {
        $errors['proof'] = 'Add at least one photo or screenshot of the work.';
    }
    return $note;
}

function money_fmt(float $n): string
{
    return cfg('currency', '₦') . number_format($n, 2);
}

function with_file_counts(array $rows, string $type = 'txn'): array
{
    $ids = array_column($rows, 'id');
    $files = attachments_for($type, $ids);
    $proof = attachments_for($type === 'txn' ? 'txnproof' : 'reqproof', $ids);
    foreach ($rows as &$r) {
        $r['files'] = count($files[(int)$r['id']] ?? []);
        $r['proof_files'] = count($proof[(int)$r['id']] ?? []);
    }
    return $rows;
}

function staff_user(int $id): array
{
    $u = q('SELECT id, name, email, phone, role, location, active FROM users WHERE id = ?', [$id])->fetch();
    if (!$u) {
        fail('Staff member not found.', 404);
    }
    $u['id'] = (int)$u['id'];
    return $u;
}

function act_home(array $in, array $me): void
{
    $todayReport = q('SELECT id FROM reports WHERE user_id = ? AND report_date = ? ORDER BY id DESC LIMIT 1', [$me['id'], today()])->fetchColumn();
    $txns = q('SELECT ' . TXN_COLS . ' ' . TXN_JOINS . ' WHERE w.user_id = ? ORDER BY w.txn_date DESC, w.id DESC LIMIT 8', [$me['id']])->fetchAll();
    $reports = q('SELECT id, report_date, location, work_type, finished FROM reports WHERE user_id = ? ORDER BY report_date DESC, id DESC LIMIT 5', [$me['id']])->fetchAll();
    $requests = q("SELECT id, amount, purpose, status, created_at FROM fund_requests WHERE user_id = ? ORDER BY id DESC LIMIT 5", [$me['id']])->fetchAll();
    json_out([
        'ok' => true,
        'wallet' => wallet_stats($me['id']),
        'today_report' => $todayReport ? (int)$todayReport : null,
        'txns' => with_file_counts($txns),
        'reports' => $reports,
        'requests' => $requests,
    ]);
}

function act_wallet(array $in, array $me): void
{
    $uid = is_admin($me) && !empty($in['user_id']) ? (int)$in['user_id'] : $me['id'];
    $user = staff_user($uid);
    $params = [$uid];
    $w = 'w.user_id = ?';
    if (valid_date($in['from'] ?? null)) {
        $w .= ' AND w.txn_date >= ?';
        $params[] = $in['from'];
    }
    if (valid_date($in['to'] ?? null)) {
        $w .= ' AND w.txn_date <= ?';
        $params[] = $in['to'];
    }
    if (in_array($in['kind'] ?? '', ['credit', 'debit', 'adjust'], true)) {
        $w .= ' AND w.kind = ?';
        $params[] = $in['kind'];
    }
    $txns = q('SELECT ' . TXN_COLS . ' ' . TXN_JOINS . " WHERE $w ORDER BY w.txn_date DESC, w.id DESC LIMIT 300", $params)->fetchAll();
    $requests = q('SELECT id, amount, purpose, needed_by, status, admin_note, created_at, decided_at FROM fund_requests WHERE user_id = ? ORDER BY id DESC LIMIT 30', [$uid])->fetchAll();
    json_out(['ok' => true, 'user' => $user, 'wallet' => wallet_stats($uid), 'txns' => with_file_counts($txns), 'requests' => with_file_counts($requests, 'request')]);
}

function load_txn(int $id, array $me): array
{
    $t = q('SELECT ' . TXN_COLS . ' ' . TXN_JOINS . ' WHERE w.id = ?', [$id])->fetch();
    if (!$t) {
        fail('Transaction not found.', 404);
    }
    // Managers see other people's expenses to review them; payments and adjustments stay with the admin.
    if (!is_admin($me) && (int)$t['user_id'] !== $me['id'] && !(can_review_money($me) && $t['kind'] === 'debit')) {
        fail('You can only view your own transactions.', 403);
    }
    return $t;
}

function act_txn_get(array $in, array $me): void
{
    $t = load_txn((int)($in['id'] ?? 0), $me);
    $t['attachments'] = attachments_for('txn', [$t['id']])[(int)$t['id']] ?? [];
    $t['proof_attachments'] = attachments_for('txnproof', [$t['id']])[(int)$t['id']] ?? [];
    $t['outcome_label'] = JOB_OUTCOMES[$t['job_outcome']] ?? '';
    if ($t['job_id']) {
        $t['job_ref'] = job_ref((int)$t['job_id']);
        // Everything spent on this job so far, so a reviewer sees repeat trips at a glance.
        $t['job_spend'] = q("SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total, COALESCE(SUM(job_outcome = 'none'),0) AS no_work
            FROM wallet_txns WHERE job_id = ? AND kind = 'debit' AND status <> 'rejected'", [$t['job_id']])->fetch();
    }
    if ($t['report_id']) {
        $t['report'] = q('SELECT id, report_date, location FROM reports WHERE id = ?', [$t['report_id']])->fetch() ?: null;
    }
    if ($t['request_id']) {
        $t['request'] = q('SELECT id, purpose, amount FROM fund_requests WHERE id = ?', [$t['request_id']])->fetch() ?: null;
        $t['request_attachments'] = attachments_for('request', [$t['request_id']])[(int)$t['request_id']] ?? [];
        $t['request_proof'] = attachments_for('reqproof', [$t['request_id']])[(int)$t['request_id']] ?? [];
    }
    $t['history'] = q("SELECT a.action, a.details, a.created_at, u.name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
                       WHERE a.entity = 'txn' AND a.entity_id = ? ORDER BY a.id", [$t['id']])->fetchAll();
    $t['lock'] = $t['kind'] === 'debit' ? edit_lock_for('expense', (int)$t['id'], $me) : null;
    json_out(['ok' => true, 'txn' => $t]);
}

/* ---------------------------------------------------------------- expenses */

function act_expense_save(array $in, array $me): void
{
    $id = (int)($in['id'] ?? 0);
    $existing = $id ? load_txn($id, $me) : null;
    if ($existing) {
        if ($existing['kind'] !== 'debit') {
            fail('Only expenses can be edited here.');
        }
        if (!is_admin($me) && !in_array($existing['status'], ['posted', 'queried'], true)) {
            fail('This expense was already reviewed, so it can\'t be changed.', 403);
        }
        require_unlocked('expense', $id, $me); // a queried one stays open: the reviewer asked for the fix (inc/edit_lock.php)
    }
    $amount = money_in($in['amount'] ?? 0);
    $date = (string)($in['txn_date'] ?? today());
    $category = str_in($in['category'] ?? '', 80);
    $desc = str_in($in['description'] ?? '', 2000);
    $errors = [];
    if ($amount <= 0 || $amount > 100000000) {
        $errors['amount'] = 'Enter an amount above 0.';
    }
    if (!valid_date($date) || $date > date('Y-m-d', strtotime('+1 day'))) {
        $errors['txn_date'] = 'Pick a valid date (not in the future).';
    }
    $cats = setting('expense_categories') ?: [];
    if ($category === '' || (!in_array($category, $cats, true) && $category !== ($existing['category'] ?? null))) {
        $errors['category'] = 'Pick a category.';
    }
    if ($desc === '') {
        $errors['description'] = 'Say what the money was for.';
    }
    $ownerId = $existing ? (int)$existing['user_id'] : $me['id'];
    // Staff must show the work the money paid for. Admins are trusted; expenses logged before this rule keep their old form.
    $needProof = !is_admin($me) && (!$existing || trim((string)$existing['proof_note']) !== '' || $existing['job_id']);
    $proofNote = $needProof ? proof_input($in, 'txnproof', $id, $errors) : str_in($in['proof_note'] ?? ($existing['proof_note'] ?? ''), 3000);
    $jobId = (int)($in['job_id'] ?? 0) ?: null;
    $outcome = (string)($in['job_outcome'] ?? '');
    // Every expense is charged to a job order: no job order, no deduction.
    if (!$jobId && $needProof) {
        require_open_job($ownerId);
        $errors['job_id'] = 'Pick the job order this money was spent on.';
    }
    if ($jobId && !isset(JOB_OUTCOMES[$outcome])) {
        $errors['job_outcome'] = 'Say how far the job got.';
    }
    if (!$jobId) {
        $outcome = '';
    }
    if ($errors) {
        json_out(['ok' => false, 'error' => 'Check the highlighted fields.', 'fields' => $errors], 422);
    }
    $job = $jobId ? spend_job($jobId, $ownerId, $me, $existing ? ((int)$existing['job_id'] ?: null) : null) : null;
    $existingFiles = $existing ? (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type='txn' AND owner_id = ?", [$id])->fetchColumn() : 0;
    $existingProof = $existing ? (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type='txnproof' AND owner_id = ?", [$id])->fetchColumn() : 0;
    if ($err = check_uploads('files', $existingFiles) ?? check_uploads('proof', $existingProof)) {
        fail($err);
    }
    $reportId = (int)($in['report_id'] ?? 0) ?: null;
    if ($reportId && !q('SELECT 1 FROM reports WHERE id = ? AND user_id = ?', [$reportId, $ownerId])->fetchColumn()) {
        $reportId = null;
    }

    db()->beginTransaction();
    if ($existing) {
        $status = $existing['status'] === 'queried' && !is_admin($me) ? 'posted' : $existing['status'];
        q('UPDATE wallet_txns SET amount = ?, effect = ?, category = ?, description = ?, route = ?, txn_date = ?, report_id = ?, status = ?,
            job_id = ?, job_outcome = ?, proof_note = ?, updated_at = NOW() WHERE id = ?',
            [$amount, -$amount, $category, $desc, str_in($in['route'] ?? '', 190), $date, $reportId, $status, $jobId, $outcome, $proofNote ?: null, $id]);
        audit('expense_update', 'txn', $id, ['amount' => $amount, 'was' => (float)$existing['amount'], 'job' => $jobId]);
    } else {
        $id = wallet_add([
            'user_id' => $me['id'], 'kind' => 'debit', 'category' => $category, 'amount' => $amount,
            'description' => $desc, 'route' => str_in($in['route'] ?? '', 190), 'txn_date' => $date,
            'report_id' => $reportId, 'created_by' => $me['id'],
        ]);
        q('UPDATE wallet_txns SET job_id = ?, job_outcome = ?, proof_note = ? WHERE id = ?', [$jobId, $outcome, $proofNote ?: null, $id]);
        audit('expense_create', 'txn', $id, ['amount' => $amount, 'category' => $category, 'job' => $jobId]);
    }
    save_uploads('txn', $id, $me['id']);
    save_uploads('txnproof', $id, $me['id'], 'proof');
    // The job's timeline shows each trip and purchase, so repeat spending on an unfinished job is plain to see.
    if ($job && (!$existing || (int)$existing['job_id'] !== $jobId || $existing['job_outcome'] !== $outcome || (float)$existing['amount'] !== $amount)) {
        job_log($jobId, 'expense', ($existing ? 'Expense updated: ' : 'Expense: ') . money_fmt($amount) . ' ' . strtolower($category)
            . ($desc !== '' ? ' (' . $desc . ')' : '') . ' — ' . JOB_OUTCOMES[$outcome] . '.' . ($proofNote !== '' ? "\nWork done: " . $proofNote : ''), null, $ownerId);
    }
    db()->commit();
    touch_change();

    if (!is_admin($me)) {
        $jobLine = $job ? "\n" . job_ref($jobId) . ' ' . $job['title'] . ' · ' . JOB_OUTCOMES[$outcome] : '';
        notify_approvers('expense', ($existing ? 'Updated expense: ' : 'New expense: ') . $me['name'] . ' · ' . money_fmt($amount),
            $category . ' — ' . $desc . $jobLine, 'txn/' . $id, $outcome === 'none');
    }
    // Staff who say the job is finished are taken to it to mark it complete with photos and the client's sign-off.
    $finish = $job && $outcome === 'done' && in_array($job['status'], JOB_ACTIVE, true)
        && in_array($ownerId, job_assignee_ids($jobId), true) ? $jobId : null;
    json_out(['ok' => true, 'id' => $id, 'wallet' => wallet_stats($ownerId), 'finish_job' => $finish]);
}

function act_expense_reply(array $in, array $me): void
{
    $t = load_txn((int)($in['id'] ?? 0), $me);
    if ((int)$t['user_id'] !== $me['id'] || $t['status'] !== 'queried') {
        fail('Only queried expenses can be answered.');
    }
    $reply = str_in($in['reply'] ?? '', 2000);
    if ($reply === '') {
        fail('Write a reply.');
    }
    $existingFiles = (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type='txn' AND owner_id = ?", [$t['id']])->fetchColumn();
    if ($err = check_uploads('files', $existingFiles)) {
        fail($err);
    }
    $existingProof = (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type='txnproof' AND owner_id = ?", [$t['id']])->fetchColumn();
    if ($err = check_uploads('proof', $existingProof)) {
        fail($err);
    }
    q("UPDATE wallet_txns SET staff_reply = ?, status = 'posted', updated_at = NOW() WHERE id = ?", [$reply, $t['id']]);
    save_uploads('txn', (int)$t['id'], $me['id']);
    save_uploads('txnproof', (int)$t['id'], $me['id'], 'proof');
    audit('expense_reply', 'txn', (int)$t['id'], ['reply' => $reply]);
    touch_change();
    notify_approvers('expense', $me['name'] . ' answered your query · ' . money_fmt((float)$t['amount']), $reply, 'txn/' . $t['id'], false);
    json_out(['ok' => true]);
}

function act_expense_delete(array $in, array $me): void
{
    $t = load_txn((int)($in['id'] ?? 0), $me);
    if (!is_admin($me) && ($t['kind'] !== 'debit' || !in_array($t['status'], ['posted', 'queried'], true))) {
        fail('Only unreviewed expenses can be deleted.', 403);
    }
    require_unlocked('expense', (int)$t['id'], $me, 'delete');
    delete_txn($t);
    json_out(['ok' => true, 'wallet' => wallet_stats((int)$t['user_id'])]);
}

function delete_txn(array $t): void
{
    db()->beginTransaction();
    delete_attachments_of('txn', (int)$t['id']);
    delete_attachments_of('txnproof', (int)$t['id']);
    q('UPDATE fund_requests SET txn_id = NULL WHERE txn_id = ?', [$t['id']]);
    q('DELETE FROM wallet_txns WHERE id = ?', [$t['id']]);
    audit('txn_delete', 'txn', (int)$t['id'], ['user' => $t['user_name'], 'kind' => $t['kind'], 'amount' => (float)$t['amount'], 'desc' => $t['description']]);
    db()->commit();
    touch_change();
}

function act_txn_delete(array $in, array $me): void
{
    require_admin();
    $t = load_txn((int)($in['id'] ?? 0), $me);
    delete_txn($t);
    json_out(['ok' => true]);
}

/* -------------------------------------------------------------- admin money */

function act_credit_send(array $in, array $me): void
{
    require_admin();
    $ids = array_values(array_unique(array_map('intval', (array)($in['user_ids'] ?? []))));
    if (!empty($in['all'])) {
        $ids = array_map('intval', q("SELECT id FROM users WHERE role IN ('staff','supervisor','subadmin','manager') AND active = 1 AND " . not_on_leave_sql())->fetchAll(PDO::FETCH_COLUMN));
    }
    $amount = money_in($in['amount'] ?? 0);
    $date = (string)($in['txn_date'] ?? today());
    $type = str_in($in['category'] ?? '', 80) ?: 'Daily allowance';
    $desc = str_in($in['description'] ?? '', 2000);
    if (!$ids) {
        fail('Pick at least one staff member.');
    }
    if ($amount <= 0) {
        fail('Enter an amount above 0.');
    }
    if (!valid_date($date)) {
        fail('Pick a valid date.');
    }
    if ($err = check_uploads('files')) {
        fail($err);
    }
    $in_ = implode(',', array_fill(0, count($ids), '?'));
    $valid = array_map('intval', q("SELECT id FROM users WHERE active = 1 AND id IN ($in_)", $ids)->fetchAll(PDO::FETCH_COLUMN));
    $job = payment_job((int)($in['job_id'] ?? 0), $valid);
    $jobId = $job ? (int)$job['id'] : null;

    db()->beginTransaction();
    $txnIds = [];
    foreach ($valid as $uid) {
        $txnIds[$uid] = wallet_add([
            'user_id' => $uid, 'kind' => 'credit', 'category' => $type, 'amount' => $amount,
            'description' => $desc, 'txn_date' => $date, 'job_id' => $jobId, 'created_by' => $me['id'],
        ]);
        audit('credit_send', 'txn', $txnIds[$uid], ['amount' => $amount, 'type' => $type, 'job' => $jobId]);
    }
    if ($job) {
        job_log($jobId, 'expense', 'Payment sent: ' . money_fmt($amount) . ' ' . strtolower($type) . ' to ' . user_names(array_keys($txnIds))
            . (count($txnIds) > 1 ? ' (' . money_fmt($amount * count($txnIds)) . ' in total)' : '') . ($desc !== '' ? ' — ' . $desc : '') . '.');
    }
    // One upload, shared by every recipient's transaction.
    if ($txnIds) {
        $first = reset($txnIds);
        $saved = save_uploads('txn', $first, $me['id']);
        foreach (array_slice($txnIds, 1, null, true) as $tid) {
            foreach ($saved as $aid) {
                q("INSERT INTO attachments (owner_type, owner_id, user_id, stored_name, thumb_name, original_name, mime, size, created_at)
                   SELECT 'txn', ?, user_id, stored_name, thumb_name, original_name, mime, size, NOW() FROM attachments WHERE id = ?", [$tid, $aid]);
            }
        }
    }
    db()->commit();
    touch_change();
    foreach ($txnIds as $uid => $tid) {
        notify([$uid], 'credit', money_fmt($amount) . ' ' . strtolower($type) . ' received',
            ($desc ? $desc . "\n" : '') . ($job ? 'For ' . job_ref($jobId) . ' ' . $job['title'] . "\n" : '')
            . 'New balance: ' . money_fmt(wallet_balance($uid)), 'txn/' . $tid);
    }
    json_out(['ok' => true, 'count' => count($txnIds)]);
}

/**
 * The job order a payment is posted to (optional). It must be open, and every recipient must be on it,
 * so money sent for a job lands with the people doing it.
 */
function payment_job(int $jobId, array $userIds): ?array
{
    if (!$jobId) {
        return null;
    }
    $j = q('SELECT id, title, status, created_by FROM jobs WHERE id = ?', [$jobId])->fetch();
    if (!$j) {
        json_out(['ok' => false, 'error' => 'That job order no longer exists. Pick another.', 'fields' => ['job_id' => 'Pick another job order.']], 422);
    }
    if (in_array($j['status'], ['done', 'cancelled'], true)) {
        json_out(['ok' => false, 'error' => 'That job order is closed, so no more money can be posted to it.', 'fields' => ['job_id' => 'This job is closed.']], 422);
    }
    $on = array_map('intval', q('SELECT user_id FROM job_assignees WHERE job_id = ? AND removed_at IS NULL', [$jobId])->fetchAll(PDO::FETCH_COLUMN));
    $on[] = (int)$j['created_by'];
    $off = array_diff($userIds, $on);
    if ($off) {
        json_out(['ok' => false, 'error' => user_names($off) . ' ' . (count($off) === 1 ? 'is' : 'are') . ' not assigned to ' . job_ref($jobId)
            . '. Assign them to the job first, or send their payment separately.', 'fields' => ['job_id' => 'Not every recipient is on this job.']], 422);
    }
    return $j;
}

function act_adjust(array $in, array $me): void
{
    require_admin();
    $uid = (int)($in['user_id'] ?? 0);
    $user = staff_user($uid);
    $amount = money_in($in['amount'] ?? 0);
    $desc = str_in($in['description'] ?? '', 2000);
    $date = (string)($in['txn_date'] ?? today());
    if ($amount == 0.0) {
        fail('Enter a positive or negative amount.');
    }
    if ($desc === '') {
        fail('Give a reason for the adjustment.');
    }
    if (!valid_date($date)) {
        fail('Pick a valid date.');
    }
    $id = wallet_add([
        'user_id' => $uid, 'kind' => 'adjust', 'category' => 'Adjustment', 'amount' => $amount,
        'description' => $desc, 'txn_date' => $date, 'created_by' => $me['id'],
    ]);
    audit('adjust', 'txn', $id, ['amount' => $amount, 'reason' => $desc]);
    touch_change();
    notify([$uid], 'adjust', 'Balance adjusted by ' . ($amount > 0 ? '+' : '-') . money_fmt(abs($amount)),
        $desc . "\nNew balance: " . money_fmt(wallet_balance($uid)), 'txn/' . $id);
    json_out(['ok' => true, 'id' => $id, 'user' => $user['name']]);
}

function act_txn_review(array $in, array $me): void
{
    if (!can_review_money($me)) {
        fail('Only admins and managers can review expenses.', 403);
    }
    $ids = array_values(array_unique(array_map('intval', (array)($in['ids'] ?? [$in['id'] ?? 0]))));
    $status = (string)($in['status'] ?? '');
    $note = str_in($in['note'] ?? '', 2000);
    if (!in_array($status, ['approved', 'queried', 'rejected', 'posted'], true)) {
        fail('Unknown review status.');
    }
    if (in_array($status, ['queried', 'rejected'], true) && $note === '') {
        fail($status === 'queried' ? 'Write the question for the staff member.' : 'Give a reason for rejecting.');
    }
    $done = 0;
    foreach ($ids as $id) {
        $t = q('SELECT ' . TXN_COLS . ' ' . TXN_JOINS . ' WHERE w.id = ?', [$id])->fetch();
        if (!$t || $t['kind'] !== 'debit') {
            continue;
        }
        if ((int)$t['user_id'] === $me['id'] && !is_admin($me)) {
            fail('Someone else has to review your own expenses.', 403);
        }
        q('UPDATE wallet_txns SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW(), updated_at = NOW() WHERE id = ?',
            [$status, $note !== '' ? $note : $t['review_note'], $me['id'], $id]);
        audit('review_' . $status, 'txn', $id, ['note' => $note, 'from' => $t['status']]);
        $done++;
        $amt = money_fmt((float)$t['amount']);
        $msg = match ($status) {
            'approved' => ["Expense approved · $amt", $t['category'], false],
            'queried'  => ["Question on your expense · $amt", $note, true],
            'rejected' => ["Expense rejected · $amt (refunded to balance)", $note, true],
            default    => ["Expense moved back to pending · $amt", $note, false],
        };
        notify([(int)$t['user_id']], 'review', $msg[0], $msg[1], 'txn/' . $id, $msg[2]);
    }
    touch_change();
    json_out(['ok' => true, 'count' => $done]);
}

function ledger_where(array $in, array &$params): string
{
    $w = ['1=1'];
    foreach (['user_id' => 'w.user_id = ?', 'kind' => 'w.kind = ?', 'category' => 'w.category = ?', 'job_id' => 'w.job_id = ?'] as $k => $sql) {
        if (!empty($in[$k])) {
            $w[] = $sql;
            $params[] = $in[$k];
        }
    }
    if (!empty($in['status'])) {
        if ($in['status'] === 'review') {
            $w[] = "w.kind = 'debit' AND w.status IN ('posted','queried')";
        } else {
            $w[] = 'w.status = ?';
            $params[] = $in['status'];
        }
    }
    if (valid_date($in['from'] ?? null)) {
        $w[] = 'w.txn_date >= ?';
        $params[] = $in['from'];
    }
    if (valid_date($in['to'] ?? null)) {
        $w[] = 'w.txn_date <= ?';
        $params[] = $in['to'];
    }
    if (!empty($in['q'])) {
        $w[] = '(w.description LIKE ? OR w.route LIKE ? OR u.name LIKE ? OR w.category LIKE ?)';
        $like = '%' . str_in($in['q'], 100) . '%';
        array_push($params, $like, $like, $like, $like);
    }
    return implode(' AND ', $w);
}

function act_ledger(array $in, array $me): void
{
    if (!can_review_money($me)) {
        fail('Only admins and managers can do that.', 403);
    }
    if (!is_admin($me)) {
        $in['kind'] = 'debit'; // managers review expenses only
    }
    $params = [];
    $where = ledger_where($in, $params);
    $rows = q('SELECT ' . TXN_COLS . ' ' . TXN_JOINS . " WHERE $where ORDER BY w.txn_date DESC, w.id DESC LIMIT 2000", $params)->fetchAll();
    $tot = q("SELECT
              COALESCE(SUM(CASE WHEN w.kind='credit' AND w.status<>'rejected' THEN w.amount END),0) AS sent,
              COALESCE(SUM(CASE WHEN w.kind='debit' AND w.status<>'rejected' THEN w.amount END),0) AS spent,
              COALESCE(SUM(CASE WHEN w.kind='adjust' THEN w.effect END),0) AS adjust,
              COUNT(*) AS n
              FROM wallet_txns w JOIN users u ON u.id = w.user_id WHERE $where", $params)->fetch();
    json_out(['ok' => true, 'items' => with_file_counts($rows), 'totals' => array_map('floatval', $tot)]);
}

function act_ledger_export(array $in, array $me): void
{
    require_admin();
    $params = [];
    $where = ledger_where($in, $params);
    $rows = q('SELECT ' . TXN_COLS . ', u.email ' . TXN_JOINS . " WHERE $where ORDER BY w.txn_date, w.id", $params);
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="wallet-ledger-' . today() . '.csv"');
    $out = fopen('php://output', 'w');
    fwrite($out, "\xEF\xBB\xBF");
    fputcsv($out, ['ID', 'Date', 'Staff', 'Email', 'Type', 'Category', 'Amount', 'Balance effect', 'Description', 'Route', 'Status', 'Review note', 'Staff reply', 'Entered by', 'Reviewed by', 'Created']);
    while ($r = $rows->fetch()) {
        fputcsv($out, [$r['id'], $r['txn_date'], $r['user_name'], $r['email'], $r['kind'], csv_safe($r['category']), $r['amount'],
            $r['status'] === 'rejected' ? 0 : $r['effect'], csv_safe((string)$r['description']), csv_safe($r['route']), $r['status'],
            csv_safe((string)$r['review_note']), csv_safe((string)$r['staff_reply']), $r['created_by_name'], $r['reviewed_by_name'], $r['created_at']]);
    }
    exit;
}

function act_balances(array $in, array $me): void
{
    require_admin();
    json_out(['ok' => true, 'items' => wallet_all_balances()]);
}

/* -------------------------------------------------------- funding requests */

function act_requests_list(array $in, array $me): void
{
    $params = [];
    $w = '1=1';
    if (!can_review_money($me)) {
        $w .= ' AND f.user_id = ?';
        $params[] = $me['id'];
    }
    if (!empty($in['status'])) {
        $w .= ' AND f.status = ?';
        $params[] = $in['status'];
    }
    $rows = q("SELECT f.*, u.name AS user_name, d.name AS decided_by_name, jb.title AS job_title, jb.status AS job_status FROM fund_requests f JOIN users u ON u.id = f.user_id
               LEFT JOIN users d ON d.id = f.decided_by LEFT JOIN jobs jb ON jb.id = f.job_id WHERE $w ORDER BY (f.status = 'pending') DESC, f.id DESC LIMIT 300", $params)->fetchAll();
    $files = attachments_for('request', array_column($rows, 'id'));
    $proof = attachments_for('reqproof', array_column($rows, 'id'));
    foreach ($rows as &$r) {
        $r['attachments'] = $files[(int)$r['id']] ?? [];
        $r['proof_attachments'] = $proof[(int)$r['id']] ?? [];
        $r['job_ref'] = $r['job_id'] ? job_ref((int)$r['job_id']) : null;
    }
    json_out(['ok' => true, 'items' => $rows]);
}

function act_request_save(array $in, array $me): void
{
    $amount = money_in($in['amount'] ?? 0);
    $purpose = str_in($in['purpose'] ?? '', 2000);
    $needed = (string)($in['needed_by'] ?? '');
    if ($amount <= 0) {
        fail('Enter an amount above 0.');
    }
    if ($purpose === '') {
        fail('Say what the money is for.');
    }
    // No money out without proof of the work done so far (admins are trusted).
    $errors = [];
    $proofNote = is_admin($me) ? str_in($in['proof_note'] ?? '', 3000) : proof_input($in, 'reqproof', 0, $errors);
    $jobId = (int)($in['job_id'] ?? 0) ?: null;
    if (!$jobId && !is_admin($me)) {
        require_open_job($me['id']);
        $errors['job_id'] = 'Pick the job order the money is for.';
    }
    if ($errors) {
        json_out(['ok' => false, 'error' => 'Show the work you have done, and the job order it is for, before asking for more money.', 'fields' => $errors], 422);
    }
    $job = $jobId ? spend_job($jobId, $me['id'], $me) : null;
    if ($err = check_uploads('files') ?? check_uploads('proof')) {
        fail($err);
    }
    q("INSERT INTO fund_requests (user_id, amount, purpose, needed_by, status, job_id, proof_note, created_at) VALUES (?,?,?,?, 'pending', ?, ?, NOW())",
        [$me['id'], $amount, $purpose, valid_date($needed) ? $needed : null, $jobId, $proofNote ?: null]);
    $id = (int)db()->lastInsertId();
    save_uploads('request', $id, $me['id']);
    save_uploads('reqproof', $id, $me['id'], 'proof');
    audit('request_create', 'request', $id, ['amount' => $amount, 'job' => $jobId]);
    touch_change();
    notify_approvers('request', 'Funding request: ' . $me['name'] . ' · ' . money_fmt($amount),
        $purpose . ($job ? "\nFor " . job_ref($jobId) . ' ' . $job['title'] : ''), 'requests');
    json_out(['ok' => true, 'id' => $id]);
}

function act_request_cancel(array $in, array $me): void
{
    $r = q('SELECT * FROM fund_requests WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
    if (!$r || ((int)$r['user_id'] !== $me['id'] && !is_admin($me))) {
        fail('Request not found.', 404);
    }
    if ($r['status'] !== 'pending') {
        fail('Only pending requests can be cancelled.');
    }
    q("UPDATE fund_requests SET status = 'cancelled', decided_at = NOW() WHERE id = ?", [$r['id']]);
    audit('request_cancel', 'request', (int)$r['id']);
    touch_change();
    json_out(['ok' => true]);
}

function act_request_decide(array $in, array $me): void
{
    if (!can_review_money($me)) {
        fail('Only admins and managers can decide funding requests.', 403);
    }
    $r = q('SELECT f.*, u.name AS user_name FROM fund_requests f JOIN users u ON u.id = f.user_id WHERE f.id = ?', [(int)($in['id'] ?? 0)])->fetch();
    if (!$r) {
        fail('Request not found.', 404);
    }
    if ((int)$r['user_id'] === $me['id'] && !is_admin($me)) {
        fail('Someone else has to decide your own funding request.', 403);
    }
    if ($r['status'] !== 'pending') {
        fail('This request was already decided.');
    }
    $note = str_in($in['note'] ?? '', 2000);
    if (empty($in['approve'])) {
        if ($note === '') {
            fail('Give a reason for declining.');
        }
        q("UPDATE fund_requests SET status = 'declined', admin_note = ?, decided_by = ?, decided_at = NOW() WHERE id = ?", [$note, $me['id'], $r['id']]);
        audit('request_decline', 'request', (int)$r['id'], ['note' => $note]);
        touch_change();
        notify([(int)$r['user_id']], 'request', 'Funding request declined · ' . money_fmt((float)$r['amount']), $note, 'requests');
        json_out(['ok' => true]);
    }
    $amount = money_in($in['amount'] ?? $r['amount']);
    if ($amount <= 0) {
        fail('Enter an amount above 0.');
    }
    db()->beginTransaction();
    $tid = wallet_add([
        'user_id' => (int)$r['user_id'], 'kind' => 'credit', 'category' => str_in($in['category'] ?? '', 80) ?: 'Work budget',
        'amount' => $amount, 'description' => 'Funding request: ' . $r['purpose'], 'txn_date' => today(),
        'request_id' => (int)$r['id'], 'job_id' => $r['job_id'] ? (int)$r['job_id'] : null, 'created_by' => $me['id'],
    ]);
    q("UPDATE fund_requests SET status = 'approved', admin_note = ?, txn_id = ?, decided_by = ?, decided_at = NOW() WHERE id = ?", [$note, $tid, $me['id'], $r['id']]);
    audit('request_approve', 'request', (int)$r['id'], ['amount' => $amount, 'txn' => $tid]);
    db()->commit();
    touch_change();
    notify([(int)$r['user_id']], 'credit', 'Funding request approved · ' . money_fmt($amount) . ' sent',
        ($note ? $note . "\n" : '') . 'New balance: ' . money_fmt(wallet_balance((int)$r['user_id'])), 'txn/' . $tid);
    json_out(['ok' => true, 'txn_id' => $tid]);
}
