<?php
// Copy to /home/zeitgei1/zprivate-app-config/config.php (File Manager → create file) and fill in the database password.
// This file is OUTSIDE the web root and is never in git. Every gate below defaults to CLOSED.
return [
    'APP_ENV' => 'production',
    'PUBLIC_WEB_URL' => 'https://private.zeitgeist.ng',

    // Database (cPanel → Manage My Databases). Only the password is yours to type.
    'DB_DSN'  => 'mysql:host=localhost;dbname=zeitgei1_private;charset=utf8mb4',
    'DB_USER' => 'zeitgei1_app',
    'DB_PASS' => 'PUT-THE-DATABASE-PASSWORD-HERE',

    // Email (verification + password reset). 'php_mail' uses this server's mail; 'disabled' keeps registration closed.
    'MAIL_MODE' => 'disabled',
    'MAIL_FROM' => 'no-reply@private.zeitgeist.ng',

    // Legal texts. While '0-unpublished', sign-up is refused in production. Set to the published version labels
    // ONLY after counsel has approved the Terms and Privacy Policy.
    'TERMS_VERSION' => '0-unpublished',
    'PRIVACY_VERSION' => '0-unpublished',

    // Activation gates (all closed). See docs/GO_LIVE.md for what each approval reference must be.
    'LEGAL_APPROVAL_REF' => '',
    'RESTRICTED_CONTENT_ENABLED' => false,
    'EXPLICIT_CONTENT_ENABLED' => false,
    'LIVE_TRANSACTIONS_ENABLED' => false,
    'PAYMENT_PROVIDER' => 'disabled',
    'PAYMENT_PROVIDER_APPROVAL_REF' => '',
    'BANK_TRANSFER_BANK_NAME' => '',
    'BANK_TRANSFER_ACCOUNT_NAME' => '',
    'BANK_TRANSFER_ACCOUNT_NUMBER' => '',
];
