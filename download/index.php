<?php
declare(strict_types=1);
// Public page where staff download the Android app. No sign-in needed: the app holds no data, it only opens the portal.
// After building a new version of the app: copy DevTech-Staff.apk into this folder and set APP_VERSION
// to the "appVersion" in the Android project's twa-manifest.json.
const APP_VERSION = '1';

$apk = __DIR__ . '/DevTech-Staff.apk';
$has = is_file($apk);
$size = $has ? number_format(filesize($apk) / 1048576, 1) . ' MB' : '';
$updated = $has ? date('j M Y', (int)filemtime($apk)) : '';
$href = 'DevTech-Staff.apk?v=' . ($has ? filemtime($apk) : 0);
$asset = fn(string $f): string => '../' . $f . '?v=' . @filemtime(dirname(__DIR__) . '/' . $f);
$here = htmlspecialchars(($_SERVER['HTTP_HOST'] ?? '') . rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? '/download/index.php'), '/') . '/', ENT_QUOTES);
?><!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#306090">
<title>Get the DevTech app</title>
<link rel="icon" href="<?= $asset('assets/logo-mark.png') ?>" type="image/png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.19.0/dist/tabler-icons.min.css">
<link rel="stylesheet" href="<?= $asset('assets/app.css') ?>">
<script>
try { var t = localStorage.getItem('dt-theme'); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
document.documentElement.dataset.os = /Android/i.test(navigator.userAgent) ? 'android'
  : (/iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) ? 'ios' : 'other';
</script>
<style>
  .dl-wrap { min-height: 100vh; display: grid; place-items: center; padding: 24px 16px; }
  .dl-card { width: min(460px, 100%); padding: 28px 22px; }
  .dl-head { text-align: center; }
  .dl-head img { width: 84px; height: 84px; display: block; margin: 0 auto 14px; }
  .dl-head p { margin-top: 6px; }
  .dl-btn { height: 50px; font-size: 16px; margin-top: 22px; }
  .dl-meta { text-align: center; margin-top: 8px; }
  .dl-card h3 { margin-top: 24px; }
  .dl-steps { margin: 10px 0 0; padding: 0; list-style: none; counter-reset: step; }
  .dl-steps li { counter-increment: step; display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; border-top: 1px solid var(--border); }
  .dl-steps li::before { content: counter(step); flex: 0 0 26px; height: 26px; border-radius: 50%; background: var(--brand-soft); color: var(--brand-text); display: grid; place-items: center; font-weight: 600; font-size: 13px; }
  .dl-note { margin-top: 18px; white-space: normal; }
  .dl-foot { text-align: center; margin-top: 20px; }
  html[data-os="ios"] .for-android, html:not([data-os="ios"]) .for-ios, html:not([data-os="other"]) .for-desktop { display: none; }
</style>
</head>
<body>
<main class="dl-wrap">
  <div class="card dl-card">
    <div class="dl-head">
      <img src="<?= $asset('assets/icons/icon-192.png') ?>" alt="">
      <h1>DevTech Staff Portal</h1>
      <p class="muted">Reports, jobs, clock-in, chat and alerts in one app. It opens the same portal you already use, with the same sign-in.</p>
    </div>

    <?php if (!$has): ?>
      <div class="note-box warn dl-note">The Android app isn't available yet. Ask your admin.</div>
    <?php else: ?>
      <div class="for-android">
        <a class="btn primary block dl-btn" href="<?= htmlspecialchars($href, ENT_QUOTES) ?>" download="DevTech-Staff.apk"><i class="ti ti-brand-android"></i>Download for Android</a>
        <p class="faint small dl-meta">Version <?= htmlspecialchars(APP_VERSION, ENT_QUOTES) ?> · <?= $size ?> · updated <?= $updated ?></p>

        <div class="note-box dl-note for-desktop"><i class="ti ti-device-mobile"></i> Open this page on your Android phone to install the app: <b><?= $here ?></b></div>

        <h3>Installing it</h3>
        <ol class="dl-steps">
          <li><span>Tap <b>Download for Android</b>. If Chrome says the file might be harmful, tap <b>Download anyway</b>.</span></li>
          <li><span>When it finishes, tap <b>Open</b>, or open <b>DevTech-Staff.apk</b> from your Downloads.</span></li>
          <li><span>If your phone asks, tap <b>Settings</b>, turn on <b>Allow from this source</b>, then go back.</span></li>
          <li><span>Tap <b>Install</b>. If Play Protect asks about the app, tap <b>More details</b>, then <b>Install anyway</b>.</span></li>
          <li><span>Open the app and sign in with your usual email and password. Allow notifications when asked, so notices, jobs and chat messages reach you.</span></li>
        </ol>
        <p class="faint small dl-note">Portal updates reach the app on their own. You only need to download it again if your admin tells you to.</p>
      </div>
    <?php endif; ?>

    <div class="for-ios">
      <div class="note-box dl-note"><b>On iPhone</b> there's no app to download. Open the portal in <b>Safari</b>, tap <b>Share</b>, then <b>Add to Home Screen</b>. Open it from the home screen icon to get alerts.</div>
    </div>

    <p class="small dl-foot"><a href="../">Open the portal in your browser instead</a></p>
  </div>
</main>
</body>
</html>
