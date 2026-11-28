<?php
declare(strict_types=1);
namespace Zg;

/** Append-only audit trail with a hash chain; serialised with an advisory lock so the chain stays linear. */
final class Audit
{
    private const FORBIDDEN = '/(password|secret|token|legalname|dateofbirth|dob|address|idnumber|iddocument|accountnumber|body|cvv|pan)/i';

    public static function sanitise(mixed $in, int $depth = 0): mixed
    {
        if ($depth > 4) return '[truncated]';
        if (is_array($in)) {
            $out = [];
            foreach (array_slice($in, 0, 50, true) as $k => $v) $out[$k] = (is_string($k) && preg_match(self::FORBIDDEN, $k)) ? '[redacted]' : self::sanitise($v, $depth + 1);
            return $out;
        }
        if (is_string($in) && mb_strlen($in) > 500) return mb_substr($in, 0, 500) . '…';
        return $in;
    }

    public static function canonical(mixed $v): string
    {
        if (is_array($v)) {
            if (array_is_list($v)) return '[' . implode(',', array_map([self::class, 'canonical'], $v)) . ']';
            ksort($v);
            $parts = [];
            foreach ($v as $k => $x) $parts[] = json_encode((string) $k, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . ':' . self::canonical($x);
            return '{' . implode(',', $parts) . '}';
        }
        return (string) json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    public static function chainHash(?string $prev, array $rec, string $iso): string
    {
        return hash('sha256', ($prev ?? 'GENESIS') . '|' . $iso . '|' . self::canonical($rec));
    }

    /**
     * @param array{actorUserId?:?string,actorRoles?:array<int,string>,action:string,resourceType:string,resourceId?:?string,outcome?:string,requestId?:?string,ipHash?:?string,userAgent?:?string,metadata?:array<string,mixed>} $rec
     */
    public static function record(array $rec): void
    {
        $rec['metadata'] = self::sanitise($rec['metadata'] ?? []);
        $rec += ['actorUserId' => null, 'actorRoles' => [], 'resourceId' => null, 'outcome' => 'SUCCESS', 'requestId' => Request::current()?->id, 'ipHash' => null, 'userAgent' => null];
        $db = Db::get();
        $db->tx(function () use ($db, $rec): void {
            $last = $db->one('SELECT `hash`, seq FROM audit_logs ORDER BY seq DESC LIMIT 1');
            $prev = $last['hash'] ?? null;
            $seq = (int) ($last['seq'] ?? 0) + 1;
            $now = Db::now();
            $hash = self::chainHash($prev ?: null, $rec, str_replace(' ', 'T', $now) . 'Z');
            $db->insert('audit_logs', [
                'id' => Db::uuid(), 'seq' => $seq, 'actorUserId' => $rec['actorUserId'], 'actorRoles' => json_encode($rec['actorRoles']),
                'action' => $rec['action'], 'resourceType' => $rec['resourceType'], 'resourceId' => $rec['resourceId'], 'outcome' => $rec['outcome'],
                'requestId' => $rec['requestId'], 'ipHash' => $rec['ipHash'], 'userAgent' => $rec['userAgent'] ? mb_substr($rec['userAgent'], 0, 200) : null,
                'metadata' => json_encode($rec['metadata'] ?: new \stdClass(), JSON_UNESCAPED_UNICODE), 'prevHash' => $prev ?: null, 'hash' => $hash, 'occurredAt' => $now,
            ]);
        }, 'zg_audit');
    }

    /** Best-effort audit for authentication events (privileged actions use record() and fail closed). */
    public static function safe(array $rec): void
    {
        try { self::record($rec); } catch (\Throwable $e) { error_log("audit write failed for {$rec['action']}: " . $e->getMessage()); }
    }
}
