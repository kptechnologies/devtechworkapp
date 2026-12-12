<?php
declare(strict_types=1);
require __DIR__ . '/inc/bootstrap.php';
start_session();
ensure_schema();
$v = fn($f) => $f . '?v=' . @filemtime(__DIR__ . '/' . $f);
$name = htmlspecialchars((string)cfg('app_name'), ENT_QUOTES);
?><!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#306090">
<meta name="csrf" content="<?= htmlspecialchars($_SESSION['csrf']) ?>">
<title><?= $name ?></title>
<link rel="icon" href="<?= $v('assets/logo-mark.png') ?>" type="image/png">
<link rel="apple-touch-icon" href="<?= $v('assets/logo-mark.png') ?>">
<link rel="manifest" href="manifest.json">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="<?= $name ?>">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.19.0/dist/tabler-icons.min.css">
<link rel="stylesheet" href="<?= $v('assets/app.css') ?>">
<script>try{var t=localStorage.getItem('dt-theme');if(t)document.documentElement.dataset.theme=t;}catch(e){}</script>
</head>
<body>
<div id="app"><div class="boot"><div class="spinner"></div></div></div>
<div id="overlay-root"></div>
<div id="toasts" aria-live="polite"></div>
<noscript><p style="padding:24px">This portal needs JavaScript turned on.</p></noscript>
<script src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"></script>
<script src="<?= $v('assets/js/core.js') ?>"></script>
<script src="<?= $v('assets/js/reports.js') ?>"></script>
<script src="<?= $v('assets/js/wallet.js') ?>"></script>
<script src="<?= $v('assets/js/jobs.js') ?>"></script>
<script src="<?= $v('assets/js/jobspend.js') ?>"></script>
<script src="<?= $v('assets/js/people.js') ?>"></script>
<script src="<?= $v('assets/js/clients.js') ?>"></script>
<script src="<?= $v('assets/js/inventory.js') ?>"></script>
<script src="<?= $v('assets/js/payroll.js') ?>"></script>
<script src="<?= $v('assets/js/overtime.js') ?>"></script>
<script src="<?= $v('assets/js/company.js') ?>"></script>
<script src="<?= $v('assets/js/queries.js') ?>"></script>
<script src="<?= $v('assets/js/lessons.js') ?>"></script>
<script src="<?= $v('assets/js/timetable.js') ?>"></script>
<script src="<?= $v('assets/js/memos.js') ?>"></script>
<script src="<?= $v('assets/js/chat.js') ?>"></script>
<script src="<?= $v('assets/js/calls.js') ?>"></script>
<script src="<?= $v('assets/js/notices.js') ?>"></script>
<script src="<?= $v('assets/js/ideas.js') ?>"></script>
<script src="<?= $v('assets/js/ai.js') ?>"></script>
<script src="<?= $v('assets/js/docs.js') ?>"></script>
<script src="<?= $v('assets/js/statement.js') ?>"></script>
<script src="<?= $v('assets/js/pdfstatement.js') ?>"></script>
<script src="<?= $v('assets/js/statementack.js') ?>"></script>
<script src="<?= $v('assets/js/editlock.js') ?>"></script>
<script src="<?= $v('assets/js/admin.js') ?>"></script>
</body>
</html>
