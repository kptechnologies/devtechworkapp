<?php
/**
 * Attachments: receipts and work photos for reports, expenses, requests and payments.
 * Files live in uploads/YYYY/MM/ (web access denied by .htaccess) and are served by file.php.
 */

const UPLOAD_TYPES = [
    'image/jpeg'      => 'jpg',
    'image/png'       => 'png',
    'image/webp'      => 'webp',
    'image/gif'       => 'gif',
    'application/pdf' => 'pdf',
];

/** School documents also take Word and Excel files. */
const DOC_TYPES = UPLOAD_TYPES + [
    'application/msword' => 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document' => 'docx',
    'application/vnd.ms-excel' => 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' => 'xlsx',
];

/** Overtime evidence also takes short videos (up to video_max_mb()). */
const OVERTIME_TYPES = DOC_TYPES + [
    'video/mp4'       => 'mp4',
    'video/quicktime' => 'mov',
    'video/webm'      => 'webm',
    'video/3gpp'      => '3gp',
    'video/x-m4v'     => 'm4v',
];

/** Audio files and voice notes, stored under these standard types (upload_mime() maps the other names they come under). */
const AUDIO_TYPES = [
    'audio/mpeg' => 'mp3',
    'audio/mp4'  => 'm4a',
    'audio/aac'  => 'aac',
    'audio/ogg'  => 'ogg',
    'audio/wav'  => 'wav',
    'audio/webm' => 'weba',
    'audio/flac' => 'flac',
];

/** Chat messages take photos, documents, audio files and voice notes (audio up to video_max_mb()). */
const CHAT_TYPES = DOC_TYPES + AUDIO_TYPES;

/** A php.ini size ("64M", "1G", "512K") in bytes; 0 means no limit. */
function ini_bytes(string $v): int
{
    $v = trim($v);
    if ($v === '' || $v === '-1') {
        return 0;
    }
    $n = (float)$v;
    return (int)match (strtolower(substr($v, -1))) {
        'g' => $n * 1073741824,
        'm' => $n * 1048576,
        'k' => $n * 1024,
        default => $n,
    };
}

/** Largest video upload in MB: the portal's setting, capped by what this PHP server accepts. */
function video_max_mb(): int
{
    $mb = max(1, (int)cfg('upload_max_video_mb', 50));
    foreach (['upload_max_filesize', 'post_max_size'] as $k) {
        $b = ini_bytes((string)ini_get($k));
        if ($b > 0) {
            $mb = min($mb, max(1, (int)floor($b / 1048576)));
        }
    }
    return $mb;
}

/** The file's real type. Office files are often detected only as a zip or OLE container, so those go by their extension. */
function upload_mime(array $f, array $types): string
{
    $mime = (string)(new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
    $ext = strtolower(pathinfo((string)$f['name'], PATHINFO_EXTENSION));
    if (isset($types['audio/mpeg'])) {
        // The same audio comes under several names, and a recorded voice note's container (WebM, MP4) is seen as video.
        $alias = [
            'audio/x-m4a' => 'audio/mp4', 'audio/m4a' => 'audio/mp4', 'audio/x-wav' => 'audio/wav', 'audio/wave' => 'audio/wav',
            'audio/vnd.wave' => 'audio/wav', 'audio/x-hx-aac-adts' => 'audio/aac', 'audio/x-aac' => 'audio/aac', 'audio/mp3' => 'audio/mpeg',
            'audio/x-mpeg' => 'audio/mpeg', 'audio/x-flac' => 'audio/flac', 'audio/x-opus+ogg' => 'audio/ogg', 'application/ogg' => 'audio/ogg',
        ];
        $mime = $alias[$mime] ?? $mime;
        $audioExt = ['weba' => 'audio/webm', 'm4a' => 'audio/mp4', 'ogg' => 'audio/ogg', 'opus' => 'audio/ogg', 'aac' => 'audio/aac', 'mp3' => 'audio/mpeg'];
        if (in_array($mime, ['video/webm', 'video/mp4', 'video/quicktime', 'video/3gpp', 'video/x-matroska'], true)) {
            if (isset($audioExt[$ext])) {
                return $audioExt[$ext];
            }
            if ($ext === 'webm' && str_starts_with((string)($f['type'] ?? ''), 'audio/')) {
                return 'audio/webm';
            }
        }
    }
    $byExt = array_flip($types)[$ext] ?? null;
    $containers = [
        'application/zip' => ['docx', 'xlsx'], 'application/octet-stream' => ['docx', 'xlsx', 'doc', 'xls'],
        'application/CDF-V2' => ['doc', 'xls'], 'application/x-ole-storage' => ['doc', 'xls'], 'application/vnd.ms-office' => ['doc', 'xls'],
    ];
    if ($byExt && !isset($types[$mime]) && in_array($ext, $containers[$mime] ?? [], true)) {
        return $byExt;
    }
    return $mime;
}

/** Normalise $_FILES[$field] (single or multiple) into a list. */
function uploaded_files(string $field = 'files'): array
{
    if (empty($_FILES[$field])) {
        return [];
    }
    $f = $_FILES[$field];
    if (!is_array($f['name'])) {
        return [$f];
    }
    $list = [];
    foreach ($f['name'] as $i => $name) {
        $list[] = ['name' => $name, 'type' => $f['type'][$i], 'tmp_name' => $f['tmp_name'][$i], 'error' => $f['error'][$i], 'size' => $f['size'][$i]];
    }
    return $list;
}

/** Validate every file first; returns an error message or null. */
function check_uploads(string $field = 'files', int $existing = 0, array $types = UPLOAD_TYPES): ?string
{
    $files = uploaded_files($field);
    $max = (int)cfg('upload_max_files', 6);
    if (count($files) + $existing > $max) {
        return "You can attach up to $max files.";
    }
    $maxBytes = (int)cfg('upload_max_mb', 8) * 1024 * 1024;
    foreach ($files as $f) {
        if (in_array($f['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
            return $f['name'] . ' is too large for the server to accept.';
        }
        if ($f['error'] !== UPLOAD_ERR_OK) {
            return 'Upload failed for ' . $f['name'] . ' (error ' . $f['error'] . ').';
        }
        $mime = upload_mime($f, $types);
        if (!isset($types[$mime])) {
            return $f['name'] . ' isn\'t a supported file. Use ' . match (true) {
                $types === UPLOAD_TYPES => 'JPG, PNG, WEBP, GIF or PDF.',
                $types === OVERTIME_TYPES => 'a photo, screenshot, video (MP4, MOV, WEBM), PDF, Word or Excel file.',
                $types === CHAT_TYPES => 'a photo, audio (MP3, M4A, OGG, WAV), PDF, Word or Excel file.',
                default => 'PDF, Word, Excel or a photo.',
            };
        }
        // Videos and audio get the larger media limit.
        $media = str_starts_with($mime, 'video/') || str_starts_with($mime, 'audio/');
        if ($f['size'] > ($media ? video_max_mb() * 1048576 : $maxBytes)) {
            return $f['name'] . ' is larger than ' . ($media ? video_max_mb() : cfg('upload_max_mb', 8)) . 'MB.';
        }
        if (str_starts_with($mime, 'image/') && @getimagesize($f['tmp_name']) === false) {
            return $f['name'] . ' isn\'t a valid image.';
        }
    }
    return null;
}

function save_uploads(string $ownerType, int $ownerId, int $userId, string $field = 'files', array $types = UPLOAD_TYPES): array
{
    $saved = [];
    $sub = date('Y/m');
    $dir = APP_ROOT . '/uploads/' . $sub;
    if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) {
        throw new RuntimeException('Cannot create upload folder.');
    }
    foreach (uploaded_files($field) as $f) {
        $mime = upload_mime($f, $types);
        $ext = $types[$mime] ?? null;
        if (!$ext) {
            continue;
        }
        $name = bin2hex(random_bytes(16)) . '.' . $ext;
        if (!move_uploaded_file($f['tmp_name'], "$dir/$name")) {
            continue;
        }
        $thumb = make_thumb("$dir/$name", $mime) ? "$sub/t_$name.jpg" : null;
        q('INSERT INTO attachments (owner_type, owner_id, user_id, stored_name, thumb_name, original_name, mime, size, created_at) VALUES (?,?,?,?,?,?,?,?,NOW())', [
            $ownerType, $ownerId, $userId, "$sub/$name", $thumb, mb_substr(basename($f['name']), 0, 190), $mime, (int)$f['size'],
        ]);
        $saved[] = (int)db()->lastInsertId();
    }
    return $saved;
}

function make_thumb(string $path, string $mime): bool
{
    if (!function_exists('imagecreatetruecolor')) {
        return false;
    }
    $src = match ($mime) {
        'image/jpeg' => @imagecreatefromjpeg($path),
        'image/png'  => @imagecreatefrompng($path),
        'image/webp' => function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($path) : false,
        'image/gif'  => @imagecreatefromgif($path),
        default      => false,
    };
    if (!$src) {
        return false;
    }
    $w = imagesx($src);
    $h = imagesy($src);
    $s = min(1, 360 / max($w, $h));
    $tw = max(1, (int)($w * $s));
    $th = max(1, (int)($h * $s));
    $dst = imagecreatetruecolor($tw, $th);
    imagefill($dst, 0, 0, imagecolorallocate($dst, 255, 255, 255));
    imagecopyresampled($dst, $src, 0, 0, 0, 0, $tw, $th, $w, $h);
    $dir = dirname($path);
    $ok = imagejpeg($dst, $dir . '/t_' . basename($path) . '.jpg', 78);
    imagedestroy($src);
    imagedestroy($dst);
    return $ok;
}

function attachments_for(string $ownerType, array $ownerIds): array
{
    $ownerIds = array_values(array_filter(array_map('intval', $ownerIds)));
    if (!$ownerIds) {
        return [];
    }
    $in = implode(',', array_fill(0, count($ownerIds), '?'));
    $rows = q("SELECT id, owner_id, original_name, mime, size, thumb_name IS NOT NULL AS has_thumb, created_at
               FROM attachments WHERE owner_type = ? AND owner_id IN ($in) ORDER BY id", array_merge([$ownerType], $ownerIds))->fetchAll();
    $out = [];
    foreach ($rows as $r) {
        $out[(int)$r['owner_id']][] = [
            'id' => (int)$r['id'], 'name' => $r['original_name'], 'mime' => $r['mime'],
            'size' => (int)$r['size'], 'thumb' => (bool)$r['has_thumb'],
        ];
    }
    return $out;
}

function delete_attachment_files(array $row): void
{
    // A payment receipt can be shared by several recipients' transactions.
    if ((int)q('SELECT COUNT(*) FROM attachments WHERE stored_name = ? AND id <> ?', [$row['stored_name'], $row['id']])->fetchColumn() > 0) {
        return;
    }
    foreach ([$row['stored_name'] ?? null, $row['thumb_name'] ?? null] as $p) {
        if ($p && is_file(APP_ROOT . '/uploads/' . $p)) {
            @unlink(APP_ROOT . '/uploads/' . $p);
        }
    }
}

function delete_attachments_of(string $ownerType, int $ownerId): void
{
    $rows = q('SELECT * FROM attachments WHERE owner_type = ? AND owner_id = ?', [$ownerType, $ownerId])->fetchAll();
    foreach ($rows as $r) {
        delete_attachment_files($r);
    }
    q('DELETE FROM attachments WHERE owner_type = ? AND owner_id = ?', [$ownerType, $ownerId]);
}
