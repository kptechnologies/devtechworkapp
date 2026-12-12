<?php
declare(strict_types=1);

require __DIR__ . '/inc/bootstrap.php';
require __DIR__ . '/inc/api_reports.php';
require __DIR__ . '/inc/api_wallet.php';
require __DIR__ . '/inc/api_admin.php';
require __DIR__ . '/inc/api_jobs.php';
require __DIR__ . '/inc/api_people.php';
require __DIR__ . '/inc/api_clients.php';
require __DIR__ . '/inc/api_payroll.php';
require __DIR__ . '/inc/company.php';
require __DIR__ . '/inc/api_queries.php';
require __DIR__ . '/inc/api_lessons.php';
require __DIR__ . '/inc/api_learning.php';
require __DIR__ . '/inc/api_timetable.php';
require __DIR__ . '/inc/api_school_docs.php';
require __DIR__ . '/inc/api_inventory.php';
require __DIR__ . '/inc/api_memos.php';
require __DIR__ . '/inc/api_notices.php';
require __DIR__ . '/inc/api_ideas.php';
require __DIR__ . '/inc/api_clock_problems.php';
require __DIR__ . '/inc/reminders.php';
require __DIR__ . '/inc/due_reminders.php';
require __DIR__ . '/inc/import.php';
require __DIR__ . '/inc/api_ai.php';
require __DIR__ . '/inc/api_docs.php';
require __DIR__ . '/inc/discipline.php';
require __DIR__ . '/inc/api_statements.php';
require __DIR__ . '/inc/api_overtime.php';
require __DIR__ . '/inc/edit_lock.php';
require __DIR__ . '/inc/api_chat.php';
require __DIR__ . '/inc/api_calls.php';

start_session();
ensure_schema();
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

$action = preg_replace('/[^a-z_]/', '', (string)($_GET['action'] ?? ''));
$IN = [];

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? ($_POST['_csrf'] ?? '');
    $CSRF_OK = is_string($token) && hash_equals($_SESSION['csrf'], $token);
    // Phone alert buttons answer a reminder with its own token instead; act_reminder_act checks one or the other.
    if (!$CSRF_OK && $action !== 'reminder_act') {
        fail('Your session expired. Reload the page and try again.', 419);
    }
    $ct = $_SERVER['CONTENT_TYPE'] ?? '';
    if (stripos($ct, 'application/json') !== false) {
        $IN = json_decode((string)file_get_contents('php://input'), true) ?: [];
    } elseif (isset($_POST['payload'])) {
        $IN = json_decode((string)$_POST['payload'], true) ?: [];
    } else {
        $IN = $_POST;
    }
} else {
    $IN = $_GET;
    // Filters arrive packed as base64 JSON in _q (see apiUrl in assets/js/core.js), so the host's
    // firewall doesn't mistake text like "Tenderlinks College" for a shell command and answer 406.
    if (isset($IN['_q']) && is_string($IN['_q'])) {
        $packed = json_decode((string)base64_decode(strtr($IN['_q'], '-_', '+/'), true), true);
        unset($IN['_q']);
        foreach (is_array($packed) ? $packed : [] as $k => $v) {
            if (is_string($k) && is_scalar($v)) {
                $IN[$k] = (string)$v;
            }
        }
    }
}

$public = ['session', 'login', 'reminder_act'];
$getAllowed = ['session', 'pulse', 'statement_ack_pending', 'statement_acks', 'home', 'notifications', 'reports_list', 'reports_feed', 'report_get', 'report_handover', 'stock_schools', 'stock_school', 'stock_counts', 'issues', 'wallet', 'txn_get',
    'ledger', 'balances', 'requests_list', 'dashboard', 'users_list', 'settings_get', 'reports_export', 'ledger_export',
    'jobs_list', 'job_get', 'jobs_export', 'jobs_due', 'job_spending', 'staff_profile', 'tools_list', 'tools_export', 'tool_get', 'attendance_today', 'attendance_list', 'attendance_export',
    'attendance_report', 'attendance_report_export', 'clients_list', 'client_get', 'payroll_list', 'payroll_detail', 'payroll_export',
    'company_wallet', 'company_txn_get', 'company_export', 'projects_list', 'project_get', 'contractors_list', 'contractor_get', 'queries_list', 'query_get',
    'lessons_list', 'lesson_plans_open', 'lesson_plan_get', 'lessons_compliance', 'lessons_schools', 'lesson_assignments_list', 'schemes_list', 'scheme_weeks',
    'trainings_list', 'training_get', 'timetable_get', 'timetable_class', 'school_docs_list', 'memos_list', 'memo_get', 'memo_people',
    'notices_active', 'notices_list', 'notice_get', 'push_key', 'alerts_status', 'ideas_list', 'idea_get', 'reminders_mine',
    'clock_problems', 'ai_status', 'ai_runs', 'ai_suggestions', 'ai_chats', 'docs_list', 'doc_get', 'doc_access_get', 'gdrive_status',
    'my_statement', 'staff_visibility', 'weekly_report_mine', 'weekly_reports', 'staff_statement', 'statements_mine',
    'overtime_mine', 'overtime_list', 'overtime_get', 'overtime_export', 'edit_requests_list',
    'chat_list', 'chat_people', 'chat_get', 'chat_sync', 'chat_message_reads', 'chat_read_log', 'call_config', 'call_get'];

$fn = 'act_' . $action;
if ($action === '' || !function_exists($fn)) {
    fail('Unknown action.', 404);
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST' && !in_array($action, $getAllowed, true)) {
    fail('Use POST for this action.', 405);
}

try {
    $ME = in_array($action, $public, true) ? current_user() : require_user();
    $fn($IN, $ME);
} catch (Throwable $e) {
    error_log('[portal] ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    fail(cfg('debug') ? $e->getMessage() : 'Something went wrong on the server. Try again.', 500);
}

/* ---------------------------------------------------------------- auth */

function brand_config(): array
{
    return [
        'app_name' => cfg('app_name'),
        'company'  => setting('company_name') ?: cfg('company'),
        'address'  => setting('company_address') ?: cfg('address', ''),
        'domain'   => cfg('domain', ''),
    ];
}

function public_config(array $me): array
{
    return brand_config() + [
        'currency'      => cfg('currency', '₦'),
        'today'         => today(),
        'poll'          => (int)cfg('poll_seconds', 10),
        'remind'        => ['default' => due_reminder_settings()['offsets'], 'choices' => DUE_REMIND_CHOICES],
        'locations'     => location_options(),
        'categories'    => array_values(setting('expense_categories') ?: []),
        'job_outcomes'  => JOB_OUTCOMES,
        'credit_types'  => array_values(setting('credit_types') ?: []),
        'allowance'     => (float)(setting('daily_allowance_default') ?: 0),
        'max_files'     => (int)cfg('upload_max_files', 6),
        'max_mb'        => (int)cfg('upload_max_mb', 8),
        'max_video_mb'  => video_max_mb(),
        'schema'        => report_schema_resolved(),
        'duties'        => DUTIES,
        'fault_types'   => fault_types(),
        'work_start'    => work_start(),
        'work_end'      => work_end(),
        'late_grace'    => late_grace(),
        'clients'       => client_names(),
        'query_categories' => QUERY_CATEGORIES,
        'lesson_subjects' => lesson_subjects(),
        'class_levels'  => class_levels(),
        'lesson_outcomes' => LESSON_OUTCOMES,
        'work_days'     => work_days(),
        'suspension'    => active_suspension($me['id']),
        'statement_ack_pending' => (bool)statement_ack_pending_row($me['id']),
        'edit_lock'     => ['minutes' => edit_lock_minutes(), 'reopen_hours' => edit_reopen_hours()],
    ] + (is_admin($me) ? [
        'company_categories' => company_categories(),
        'project_categories' => project_categories(),
        'payment_methods'    => CTXN_METHODS,
    ] : []);
}

function act_session(array $in, ?array $me): void
{
    json_out([
        'ok'     => true,
        'csrf'   => $_SESSION['csrf'],
        'user'   => $me,
        'config' => $me ? public_config($me) : brand_config(),
    ]);
}

function act_login(array $in, ?array $me): void
{
    $email = strtolower(str_in($in['email'] ?? '', 190));
    $pass = (string)($in['password'] ?? '');
    $u = q('SELECT * FROM users WHERE email = ?', [$email])->fetch();
    $generic = 'That email and password don\'t match.';
    if (!$u) {
        password_verify($pass, '$2y$10$usesomesillystringfore7hnbRJHxXVLeakoG8K30oukPsA.ztMG'); // even out timing
        fail($generic, 401);
    }
    if ($u['locked_until'] && strtotime($u['locked_until']) > time()) {
        fail('Too many attempts. Try again in a few minutes.', 429);
    }
    if (!(int)$u['active']) {
        fail('This account is deactivated. Contact your admin.', 403);
    }
    if (!$u['password_hash']) {
        fail('Your account has no password yet. Ask your admin to set one.', 403);
    }
    if (!password_verify($pass, $u['password_hash'])) {
        $fails = (int)$u['failed_logins'] + 1;
        q('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', [
            $fails >= 5 ? 0 : $fails, $fails >= 5 ? date('Y-m-d H:i:s', time() + 900) : null, $u['id'],
        ]);
        fail($generic, 401);
    }
    if (password_needs_rehash($u['password_hash'], PASSWORD_DEFAULT)) {
        q('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($pass, PASSWORD_DEFAULT), $u['id']]);
    }
    session_regenerate_id(true);
    $_SESSION['uid'] = (int)$u['id'];
    $_SESSION['csrf'] = bin2hex(random_bytes(32));
    q('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login = NOW() WHERE id = ?', [$u['id']]);
    act_session([], current_user(true));
}

function act_logout(array $in, array $me): void
{
    $_SESSION = [];
    session_regenerate_id(true);
    $_SESSION['csrf'] = bin2hex(random_bytes(32));
    json_out(['ok' => true, 'csrf' => $_SESSION['csrf']]);
}

function act_password_change(array $in, array $me): void
{
    $u = q('SELECT password_hash FROM users WHERE id = ?', [$me['id']])->fetch();
    if (!password_verify((string)($in['current'] ?? ''), (string)$u['password_hash'])) {
        fail('Your current password is wrong.');
    }
    $new = (string)($in['new'] ?? '');
    if (strlen($new) < 8) {
        fail('Use at least 8 characters.');
    }
    q('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($new, PASSWORD_DEFAULT), $me['id']]);
    audit('password_change', 'user', $me['id']);
    json_out(['ok' => true]);
}

function act_profile_save(array $in, array $me): void
{
    q('UPDATE users SET phone = ?, location = ? WHERE id = ?', [str_in($in['phone'] ?? '', 40), str_in($in['location'] ?? '', 120), $me['id']]);
    json_out(['ok' => true, 'user' => current_user(true)]);
}

/* ------------------------------------------------- live pulse + notifications */

function act_pulse(array $in, array $me): void
{
    $out = [
        'ok'      => true,
        'change'  => (float)(json_decode((string)(q("SELECT v FROM settings WHERE k = '_last_change'")->fetchColumn() ?: '0'), true) ?: 0),
        'unread'  => (int)q('SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL', [$me['id']])->fetchColumn(),
        'wallet'  => wallet_stats($me['id']),
        'queries' => query_badge($me),
        'lessons' => lesson_badge($me),
        'memos'   => memo_badge($me),
        'notices' => notice_badge($me),
        'ideas'   => idea_badge($me),
        'due_reminders' => due_reminders_for($me['id']),
        'statement_ack_pending' => (bool)statement_ack_pending_row($me['id']),
        'my_overtime' => overtime_unanswered($me['id']),
        'chat'    => $chat = chat_badge($me),
        'chat_alert' => $chat ? chat_alert($me) : null,
        'call'    => call_incoming($me),
    ] + job_badges($me);
    chat_touch_seen($me);
    if (is_management($me)) {
        $out['overtime'] = count(overtime_claims_pending($me['id']));
    }
    if (can_review_money($me)) {
        $out['pending_reviews'] = (int)q("SELECT COUNT(*) FROM wallet_txns WHERE kind='debit' AND status='posted'")->fetchColumn();
        $out['pending_requests'] = (int)q("SELECT COUNT(*) FROM fund_requests WHERE status='pending'")->fetchColumn();
        if (is_admin($me)) {
            $out['pending_overtime'] = count(payroll_overtime_pending());
            $out['clock_problems'] = (int)q('SELECT COUNT(DISTINCT user_id) FROM location_events WHERE created_at >= ?', [today()])->fetchColumn();
            $out['edit_requests'] = (int)q("SELECT COUNT(*) FROM edit_requests WHERE status = 'pending'")->fetchColumn();
        }
    }
    maybe_run_reminders(); // fallback for hosts without a cron job
    maybe_run_due_reminders();
    maybe_clock_problems_cleanup();
    json_out($out);
}

function act_notifications(array $in, array $me): void
{
    $rows = q('SELECT id, type, title, body, link, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40', [$me['id']])->fetchAll();
    json_out(['ok' => true, 'items' => $rows]);
}

function act_notifications_read(array $in, array $me): void
{
    q('UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL', [$me['id']]);
    json_out(['ok' => true]);
}

/* -------------------------------------------------------------- attachments */

function act_attachment_delete(array $in, array $me): void
{
    $a = q('SELECT * FROM attachments WHERE id = ?', [(int)($in['id'] ?? 0)])->fetch();
    if (!$a) {
        fail('File not found.', 404);
    }
    if ($a['owner_type'] === 'schooldoc') {
        fail('Remove school documents from the school\'s Documents list.', 403);
    }
    if (!is_admin($me)) {
        if ((int)$a['user_id'] !== $me['id']) {
            fail('You can only remove your own files.', 403);
        }
        if (in_array($a['owner_type'], ['txn', 'txnproof'], true)) {
            $st = q('SELECT status FROM wallet_txns WHERE id = ?', [$a['owner_id']])->fetchColumn();
            if (!in_array($st, ['posted', 'queried'], true)) {
                fail('This expense has been reviewed, so its receipts and proof are locked.', 403);
            }
        }
        // An expense or funding request must keep its proof of work: add the new photo first, then remove the old one.
        if (in_array($a['owner_type'], ['txnproof', 'reqproof'], true)
            && (int)q('SELECT COUNT(*) FROM attachments WHERE owner_type = ? AND owner_id = ?', [$a['owner_type'], $a['owner_id']])->fetchColumn() <= 1) {
            fail('Proof of work must keep at least one photo. Add the new one first, then remove this one.', 403);
        }
        if ($a['owner_type'] === 'reqproof' && q('SELECT status FROM fund_requests WHERE id = ?', [$a['owner_id']])->fetchColumn() !== 'pending') {
            fail('This request has been decided, so its proof is locked.', 403);
        }
        // Files on a record are part of it: once the record is locked only an admin can remove them (inc/edit_lock.php).
        $lockType = ['report' => 'report', 'txn' => 'expense', 'txnproof' => 'expense', 'overtime' => 'overtime', 'lprep' => 'lesson_plan', 'lplan' => 'lesson_plan',
            'lclass' => 'lesson_class', 'lwork' => 'lesson_class'][$a['owner_type']] ?? null;
        if ($lockType) {
            require_unlocked($lockType, (int)$a['owner_id'], $me);
        }
        if ($a['owner_type'] === 'jobnote' && strtotime($a['created_at']) < time() - edit_lock_minutes() * 60) {
            fail('Photos on a job update can’t be removed more than ' . edit_lock_label() . ' after they were posted. Ask an admin to remove it.', 403);
        }
        if ($a['owner_type'] === 'query') {
            $st = q('SELECT status FROM staff_queries WHERE id = ?', [$a['owner_id']])->fetchColumn();
            if (!in_array($st, ['open', 'replied'], true)) {
                fail('This query is closed, so its files are locked.', 403);
            }
        }
        if (in_array($a['owner_type'], ['attend', 'attendout'], true)) {
            fail('Clock-in photos can\'t be removed.', 403);
        }
        if ($a['owner_type'] === 'report' && str_starts_with($a['mime'], 'image/')
            && (int)q("SELECT COUNT(*) FROM attachments WHERE owner_type = 'report' AND owner_id = ? AND mime LIKE 'image/%'", [$a['owner_id']])->fetchColumn() <= 1) {
            fail('A daily report must keep at least one photo. To replace it, add the new photo and save the report, then remove this one.', 403);
        }
        if (in_array($a['owner_type'], HANDOVER_PHOTOS, true)) {
            fail('Handover photos can\'t be removed. To change one, edit the report and take a new photo.', 403);
        }
        if ($a['owner_type'] === 'takeover') {
            fail('Takeover photos can\'t be removed: they show what was found on arrival.', 403);
        }
        if ($a['owner_type'] === 'overtime'
            && !in_array(q('SELECT status FROM overtime_claims WHERE id = ?', [$a['owner_id']])->fetchColumn(), ['open', 'skipped', 'submitted'], true)) {
            fail('This overtime has been decided, so its evidence is locked.', 403);
        }
        // Lesson evidence is locked once submitted, except while it is returned for fixing.
        if (in_array($a['owner_type'], ['lprep', 'lplan'], true)
            && q('SELECT status FROM lesson_plans WHERE id = ?', [$a['owner_id']])->fetchColumn() !== 'returned') {
            fail('Lesson plan files can only be changed while the plan is returned to you.', 403);
        }
        if (in_array($a['owner_type'], ['lclass', 'lwork'], true)
            && q('SELECT status FROM lesson_sessions WHERE id = ?', [$a['owner_id']])->fetchColumn() !== 'returned') {
            fail('Class photos can only be changed while the class is returned to you.', 403);
        }
        if ($a['owner_type'] === 'trainproof'
            && !in_array(q('SELECT status FROM training_assignees WHERE id = ?', [$a['owner_id']])->fetchColumn(), ['todo', 'returned'], true)) {
            fail('Training proof is locked once submitted, unless it is returned to you.', 403);
        }
        if ($a['owner_type'] === 'jobnote') {
            $st = q('SELECT j.status FROM job_updates ju JOIN jobs j ON j.id = ju.job_id WHERE ju.id = ?', [$a['owner_id']])->fetchColumn();
            if (in_array($st, ['awaiting_check', 'done'], true)) {
                fail('This job has been sent for checking, so its photos are locked.', 403);
            }
        }
    }
    delete_attachment_files($a);
    q('DELETE FROM attachments WHERE id = ?', [$a['id']]);
    audit('attachment_delete', $a['owner_type'], (int)$a['owner_id'], ['file' => $a['original_name']]);
    json_out(['ok' => true]);
}
