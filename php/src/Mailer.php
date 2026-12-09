<?php
declare(strict_types=1);
namespace Zg;

/** Transactional email via the host's local MTA (PHP mail()). Disabled by default: registration/reset stay closed until MAIL_MODE is set. */
final class Mailer
{
    /** @var array<int,array{to:string,subject:string,body:string}> */
    public static array $outbox = []; // populated in tests (MAIL_MODE=memory)

    public static function configured(): bool
    {
        $c = Config::get();
        return in_array($c->str('MAIL_MODE'), ['php_mail', 'smtp', 'memory'], true) && $c->str('MAIL_FROM') !== '';
    }

    /** @param array<string,string> $d */
    public static function send(string $to, string $template, array $d): void
    {
        if (!self::configured() || Qa::isSyntheticAddress($to)) return; // synthetic QA mailboxes never receive mail
        [$subject, $body] = match ($template) {
            'verify-email' => ['Confirm your ZEITGEIST PRIVATE email', "Welcome.\n\nConfirm your email to finish creating your account (link valid for 24 hours):\n{$d['url']}\n\nIf this wasn't you, ignore this message."],
            'already-registered' => ['Sign in to ZEITGEIST PRIVATE', "Someone tried to create an account with this email, but one already exists.\n\nSign in: {$d['signInUrl']}\n\nIf this wasn't you, you can ignore this message."],
            'password-reset' => ['Reset your ZEITGEIST PRIVATE password', "Use this link to choose a new password (valid for 30 minutes):\n{$d['url']}\n\nIf you didn't ask for this, ignore it; your password has not changed."],
            'studio-invitation' => ["{$d['studioName']} invited you to ZEITGEIST PRIVATE", "{$d['studioName']} has invited you to work with them. Review the invitation and decide what, if anything, to allow:\n{$d['url']}\n\nYou can end the relationship at any time."],
            'lead-thanks' => ['Thanks for your interest in ZEITGEIST PRIVATE', "Hi {$d['name']},\n\nThanks for your interest in creating on ZEITGEIST PRIVATE. Creators receive 95% of what members pay. You can start your application here:\n{$d['url']}\n\nYou are 18+, you will verify your identity, and your legal name is never shown to members. If this wasn't you, ignore this message."],
            'claim-page' => ['Claim your page on ZEITGEIST PRIVATE', "Use this link to confirm this email address and claim your page (valid for 7 days):\n{$d['url']}\n\nClaiming confirms your email only. To open a creator page you will still create an account and be verified as an adult, which a person reviews. Your legal name is never shown to members.\n\nIf this wasn't you, ignore this message and nothing will happen."],
            'lead-alert' => ['New creator lead', "{$d['name']} <{$d['email']}> asked to be contacted about creating on ZEITGEIST PRIVATE. Details are in the admin leads list."],
            'password-changed' => ['Your ZEITGEIST PRIVATE password was changed', "Your password was changed. If this wasn't you, reset it immediately and contact support."],
            'security-alert' => ['Security alert for your ZEITGEIST PRIVATE account', ($d['event'] ?? 'A security event occurred.') . "\n\nIf this wasn't you, reset your password immediately."],
            default => throw new \InvalidArgumentException("Unknown mail template $template"),
        };
        $c = Config::get();
        if ($c->str('MAIL_MODE') === 'memory') { self::$outbox[] = ['to' => $to, 'subject' => $subject, 'body' => $body]; return; }
        $from = $c->str('MAIL_FROM');
        try {
            $ok = ($c->str('MAIL_MODE') === 'php_mail' && function_exists('mail'))
                ? @mail($to, '=?UTF-8?B?' . base64_encode($subject) . '?=', $body, 'From: ZEITGEIST PRIVATE <' . $from . ">\r\nContent-Type: text/plain; charset=UTF-8\r\nX-Auto-Response-Suppress: All")
                : self::smtp($to, $subject, $body, $from);
        } catch (\Throwable $e) {
            $ok = false;
            error_log("mail error for template $template: " . $e->getMessage());
        }
        if (!$ok) error_log("mail delivery failed for template $template"); // never throws: a mail problem must not break sign-up or password flows
    }

    /**
     * Minimal SMTP client for hosts that disable PHP mail(). Defaults to the server's own MTA on 127.0.0.1:25 (no auth needed when the
     * sender domain is local). MAIL_SMTP_HOST/PORT/USER/PASS are optional; credentials are only ever sent after STARTTLS.
     */
    private static function smtp(string $to, string $subject, string $body, string $from): bool
    {
        $c = Config::get();
        $host = $c->str('MAIL_SMTP_HOST') ?: '127.0.0.1';
        $port = $c->int('MAIL_SMTP_PORT') ?: 25;
        $user = $c->str('MAIL_SMTP_USER');
        $fp = @stream_socket_client("tcp://$host:$port", $en, $es, 8);
        if (!$fp) throw new \RuntimeException("smtp connect failed: $es");
        stream_set_timeout($fp, 10);
        $read = function () use ($fp): array {
            $code = 0; $text = '';
            while (($l = fgets($fp, 1024)) !== false) { $text .= $l; $code = (int) substr($l, 0, 3); if (isset($l[3]) && $l[3] === ' ') break; }
            return [$code, $text];
        };
        $cmd = function (string $line, int $expect) use ($fp, $read): string {
            fwrite($fp, $line . "\r\n");
            [$code, $text] = $read();
            if ($code !== $expect) throw new \RuntimeException('smtp rejected a command (' . $code . ')');
            return $text;
        };
        try {
            [$code] = $read(); if ($code !== 220) throw new \RuntimeException("smtp greeting $code");
            $domain = substr(strrchr($from, '@') ?: '@zeitgeist.ng', 1);
            $caps = $cmd("EHLO $domain", 250);
            if ($user !== '') {
                if (!str_contains($caps, 'STARTTLS')) throw new \RuntimeException('smtp server offers no STARTTLS; refusing to send credentials');
                $cmd('STARTTLS', 220);
                if (!@stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) throw new \RuntimeException('smtp STARTTLS failed');
                $cmd("EHLO $domain", 250);
                $cmd('AUTH LOGIN', 334); $cmd(base64_encode($user), 334); $cmd(base64_encode($c->str('MAIL_SMTP_PASS')), 235);
            }
            $cmd("MAIL FROM:<$from>", 250);
            $cmd("RCPT TO:<$to>", 250);
            $cmd('DATA', 354);
            $msg = 'From: ZEITGEIST PRIVATE <' . $from . ">\r\nTo: <$to>\r\nSubject: =?UTF-8?B?" . base64_encode($subject) . "?=\r\nDate: " . gmdate('r') . "\r\nMessage-ID: <" . bin2hex(random_bytes(12)) . '@' . $domain . ">\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\nX-Auto-Response-Suppress: All\r\n\r\n";
            $msg .= preg_replace('/^\./m', '..', str_replace(["\r\n", "\r"], "\n", $body));
            $msg = str_replace("\n", "\r\n", $msg);
            $cmd($msg . "\r\n.", 250);
            $cmd('QUIT', 221);
            return true;
        } finally {
            @fclose($fp);
        }
    }
}
