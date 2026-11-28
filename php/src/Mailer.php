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
        return in_array($c->str('MAIL_MODE'), ['php_mail', 'memory'], true) && $c->str('MAIL_FROM') !== '';
    }

    /** @param array<string,string> $d */
    public static function send(string $to, string $template, array $d): void
    {
        if (!self::configured()) return;
        [$subject, $body] = match ($template) {
            'verify-email' => ['Confirm your ZEITGEIST PRIVATE email', "Welcome.\n\nConfirm your email to finish creating your account (link valid for 24 hours):\n{$d['url']}\n\nIf this wasn't you, ignore this message."],
            'already-registered' => ['Sign in to ZEITGEIST PRIVATE', "Someone tried to create an account with this email, but one already exists.\n\nSign in: {$d['signInUrl']}\n\nIf this wasn't you, you can ignore this message."],
            'password-reset' => ['Reset your ZEITGEIST PRIVATE password', "Use this link to choose a new password (valid for 30 minutes):\n{$d['url']}\n\nIf you didn't ask for this, ignore it; your password has not changed."],
            'studio-invitation' => ["{$d['studioName']} invited you to ZEITGEIST PRIVATE", "{$d['studioName']} has invited you to work with them. Review the invitation and decide what, if anything, to allow:\n{$d['url']}\n\nYou can end the relationship at any time."],
            'lead-thanks' => ['Thanks for your interest in ZEITGEIST PRIVATE', "Hi {$d['name']},\n\nThanks for your interest in creating on ZEITGEIST PRIVATE. Creators keep 85% of what members pay. You can start your application here:\n{$d['url']}\n\nYou are 18+, you will verify your identity, and your legal name is never shown to members. If this wasn't you, ignore this message."],
            'lead-alert' => ['New creator lead', "{$d['name']} <{$d['email']}> asked to be contacted about creating on ZEITGEIST PRIVATE. Details are in the admin leads list."],
            'password-changed' => ['Your ZEITGEIST PRIVATE password was changed', "Your password was changed. If this wasn't you, reset it immediately and contact support."],
            'security-alert' => ['Security alert for your ZEITGEIST PRIVATE account', ($d['event'] ?? 'A security event occurred.') . "\n\nIf this wasn't you, reset your password immediately."],
            default => throw new \InvalidArgumentException("Unknown mail template $template"),
        };
        $c = Config::get();
        if ($c->str('MAIL_MODE') === 'memory') { self::$outbox[] = ['to' => $to, 'subject' => $subject, 'body' => $body]; return; }
        $headers = 'From: ZEITGEIST PRIVATE <' . $c->str('MAIL_FROM') . ">\r\nContent-Type: text/plain; charset=UTF-8\r\nX-Auto-Response-Suppress: All";
        if (!@mail($to, '=?UTF-8?B?' . base64_encode($subject) . '?=', $body, $headers)) error_log("mail() failed for template $template");
    }
}
