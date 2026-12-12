<?php
declare(strict_types=1);
/* Serves attachments only to their owner or an admin. ?id=123[&thumb=1][&download=1] */
require __DIR__ . '/inc/bootstrap.php';
require __DIR__ . '/inc/api_school_docs.php';
start_session();
ensure_schema();

$me = current_user();
if (!$me) {
    http_response_code(401);
    exit('Sign in first.');
}
// Release the session lock: a long video download mustn't hold up the user's other requests.
session_write_close();
$a = q('SELECT * FROM attachments WHERE id = ?', [(int)($_GET['id'] ?? 0)])->fetch();
if (!$a) {
    http_response_code(404);
    exit('Not found.');
}
// Management sees work files (reports, jobs, lessons, queries, attendance, tools); managers also see expense receipts and request files.
$managerFile = (is_management($me) && in_array($a['owner_type'], ['report', 'attend', 'attendout', 'tool', 'avatar', 'query', 'jobnote',
    'lprep', 'lplan', 'lclass', 'lwork', 'lbrief', 'trainref', 'trainproof'], true))
    || (can_review_money($me) && in_array($a['owner_type'], ['txn', 'txnproof', 'request', 'reqproof'], true));
// The ideas board is open to everyone, so its photos are too.
$managerFile = $managerFile || $a['owner_type'] === 'idea';
// Overtime evidence: every management role reviews or recommends on claims.
$managerFile = $managerFile || (is_management($me) && $a['owner_type'] === 'overtime');
// Handover photos (front and back of the class, components left): management, the staff at that school, and whoever sent them.
if (in_array($a['owner_type'], HANDOVER_PHOTOS, true)) {
    $loc = q('SELECT location FROM reports WHERE id = ?', [$a['owner_id']])->fetchColumn();
    $managerFile = $loc !== false && can_view_handover((string)$loc, $me);
}
// Photos an admin added to a stock record at a school: whoever may see that school's stock.
if ($a['owner_type'] === 'stock') {
    $school = q('SELECT school FROM stock_records WHERE id = ?', [$a['owner_id']])->fetchColumn();
    $managerFile = $school !== false && can_view_handover((string)$school, $me);
}
// Photos taken when taking over a school's stock (what was found on arrival): whoever may see that school's stock, and whoever took them.
if ($a['owner_type'] === 'takeover') {
    $school = q('SELECT school FROM stock_takeovers WHERE id = ?', [$a['owner_id']])->fetchColumn();
    $managerFile = $school !== false && can_view_handover((string)$school, $me);
}
// School documents: management, and staff assigned to that school.
if ($a['owner_type'] === 'schooldoc') {
    $school = q('SELECT c.name FROM school_docs d JOIN clients c ON c.id = d.client_id WHERE d.id = ?', [$a['owner_id']])->fetchColumn();
    $managerFile = $school !== false && school_doc_can_view((string)$school, $me);
}
// Files sent in a chat: the people in that chat.
if ($a['owner_type'] === 'chatmsg') {
    $managerFile = (bool)q('SELECT 1 FROM chat_messages x JOIN chat_members m ON m.chat_id = x.chat_id AND m.user_id = ? WHERE x.id = ?',
        [$me['id'], $a['owner_id']])->fetchColumn();
}
if (!is_admin($me) && !$managerFile) {
    $owner = match ($a['owner_type']) {
        'report', 'ho_front', 'ho_back', 'ho_kit' => q('SELECT user_id FROM reports WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        'takeover' => q('SELECT user_id FROM stock_takeovers WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        'txn', 'txnproof' => q('SELECT user_id FROM wallet_txns WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        'request', 'reqproof' => q('SELECT user_id FROM fund_requests WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        'attend', 'attendout' => q('SELECT user_id FROM attendance WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        'tool'    => q('SELECT holder_id FROM tools WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        'avatar'  => $a['owner_id'],
        // Statements of account: the staff member they were sent to.
        'statement' => $a['owner_id'],
        'query'   => q('SELECT user_id FROM staff_queries WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        // Lesson evidence (including photos of pupils): only the staff member who took it, and admins.
        'lprep', 'lplan' => q('SELECT user_id FROM lesson_plans WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        'lclass', 'lwork' => q('SELECT user_id FROM lesson_sessions WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        // Admin's lesson brief and training materials: the staff it was given to. Training proof: the staff member who sent it.
        'lbrief' => q('SELECT user_id FROM lesson_plans WHERE assignment_id = ? AND user_id = ?', [$a['owner_id'], $me['id']])->fetchColumn(),
        'trainref' => q('SELECT user_id FROM training_assignees WHERE training_id = ? AND user_id = ?', [$a['owner_id'], $me['id']])->fetchColumn(),
        'trainproof' => q('SELECT user_id FROM training_assignees WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        'overtime' => q('SELECT user_id FROM overtime_claims WHERE id = ?', [$a['owner_id']])->fetchColumn(),
        // Job photos: whoever logged the job and the staff currently on it.
        'jobnote' => q('SELECT ? FROM job_updates ju JOIN jobs j ON j.id = ju.job_id WHERE ju.id = ? AND (j.created_by = ?
                        OR EXISTS (SELECT 1 FROM job_assignees a WHERE a.job_id = j.id AND a.user_id = ? AND a.removed_at IS NULL))',
                        [$me['id'], $a['owner_id'], $me['id'], $me['id']])->fetchColumn(),
        default   => null,
    };
    if ((int)$owner !== $me['id']) {
        http_response_code(403);
        exit('You don\'t have access to this file.');
    }
}

$thumb = !empty($_GET['thumb']) && $a['thumb_name'];
$rel = $thumb ? $a['thumb_name'] : $a['stored_name'];
$path = realpath(APP_ROOT . '/uploads/' . $rel);
$base = realpath(APP_ROOT . '/uploads');
if (!$path || !$base || !str_starts_with($path, $base) || !is_file($path)) {
    http_response_code(404);
    exit('File missing.');
}
$mime = $thumb ? 'image/jpeg' : $a['mime'];
if (!isset(OVERTIME_TYPES[$mime]) && !isset(AUDIO_TYPES[$mime])) {
    $mime = 'application/octet-stream';
}
$name = preg_replace('/[^\w.\- ]+/u', '_', $a['original_name']);
$size = filesize($path);
header('Content-Type: ' . $mime);
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
header('Cache-Control: private, max-age=86400');
header('Accept-Ranges: bytes');
// Word and Excel files can't be shown in the browser, so they always download.
$inline = empty($_GET['download']) && (str_starts_with($mime, 'image/') || str_starts_with($mime, 'video/') || str_starts_with($mime, 'audio/') || $mime === 'application/pdf');
header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . $name . '"');

// Videos and audio are played in pieces: phones (iPhone especially) ask for byte ranges and won't play without them.
$start = 0;
$end = $size - 1;
if ($size > 0 && preg_match('/^bytes=(\d*)-(\d*)$/', (string)($_SERVER['HTTP_RANGE'] ?? ''), $m) && ($m[1] !== '' || $m[2] !== '')) {
    if ($m[1] === '') {
        $start = max(0, $size - (int)$m[2]); // the last N bytes
    } else {
        $start = (int)$m[1];
        $end = $m[2] === '' ? $end : min($end, (int)$m[2]);
    }
    if ($start > $end || $start >= $size) {
        http_response_code(416);
        header('Content-Range: bytes */' . $size);
        exit;
    }
    http_response_code(206);
    header("Content-Range: bytes $start-$end/$size");
}
header('Content-Length: ' . ($end - $start + 1));
if ($start === 0 && $end === $size - 1) {
    readfile($path);
    exit;
}
$fp = fopen($path, 'rb');
fseek($fp, $start);
$left = $end - $start + 1;
while ($left > 0 && !feof($fp)) {
    $chunk = fread($fp, min(65536, $left));
    if ($chunk === false) {
        break;
    }
    echo $chunk;
    $left -= strlen($chunk);
}
fclose($fp);
