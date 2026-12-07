<?php
// Copy to config.php (install.php does this for you) and fill in your details.
return [
    'app_name' => 'DevTech Staff Portal',
    'company'  => 'DevTech Hub Ventures',
    'address'  => 'Ikechy Plaza, Plot 947 Corridor Layout, Shop 17/18 Monaque Junction, Enugu State',
    'domain'   => 'devtech.ng',
    'base_url' => '',              // e.g. https://portal.example.com (used in email links)
    'timezone' => 'Africa/Lagos',
    'currency' => '₦',
    'debug'    => false,

    'db' => [
        'host' => 'localhost',
        'port' => 3306,
        'name' => '',
        'user' => '',
        'pass' => '',
    ],

    // Email notifications. Leave host empty to use PHP mail().
    'smtp' => [
        'enabled'    => false,
        'host'       => '',        // e.g. mail.yourdomain.com
        'port'       => 465,       // 465 = SSL, 587 = STARTTLS
        'secure'     => 'ssl',     // ssl | tls | none
        'user'       => '',
        'pass'       => '',
        'from_email' => '',        // e.g. portal@devtech.ng
        'from_name'  => 'DevTech Staff Portal',
    ],

    'upload_max_mb'   => 8,
    'upload_max_files'=> 6,
    'upload_max_video_mb' => 50, // overtime evidence videos; also capped by PHP's upload_max_filesize and post_max_size
    'poll_seconds'    => 10,

    // In-app voice and video calls in the chat. Calls go phone to phone where the networks allow it; on mobile data
    // many can only connect through a relay (TURN). Fill in ONE of the three options below; leave the rest empty.
    'calls' => [
        // 1. Cloudflare: dash.cloudflare.com → Realtime → TURN Server → create a TURN key. Paste its key ID and its
        //    secret (shown only once; if lost, create a new key). Paid by use: $0.05 per GB Cloudflare relays, and
        //    only calls that need the relay use it (roughly 1 MB a minute for voice, 7-8 MB a minute for video).
        'cloudflare_key_id'    => '',
        'cloudflare_api_token' => '', // the key's secret
        // 2. Your own coturn server set up with use-auth-secret and static-auth-secret=<the same secret as here>.
        'turn_urls'   => [],   // e.g. ['turn:turn.example.com:3478', 'turns:turn.example.com:5349']
        'turn_secret' => '',
        // 3. Any provider with a fixed login, e.g. Metered: copy the iceServers list from its dashboard, like
        //    [['urls' => 'turn:global.relay.example.com:80', 'username' => '...', 'credential' => '...']]
        'ice_servers' => [],
    ],

    'locations' => [
        'Donbrowno College', 'Donbrowno Primary', 'Tenderlinks College', 'Tenderlinks Primary',
        'Mayday School', 'Soar High', 'Brightland School', 'Office', 'Other (specify in remarks)',
    ],
    'expense_categories' => [
        'Transportation', 'Work materials / items bought', 'Logistics / delivery',
        'Data / airtime', 'Feeding', 'Repairs / parts', 'Other',
    ],
    'credit_types' => ['Daily allowance', 'Work budget', 'Top-up'],
    'daily_allowance_default' => 0,
];
