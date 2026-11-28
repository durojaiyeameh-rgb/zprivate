<?php
declare(strict_types=1);
namespace Zg;

use PDO;

/** PDO wrapper. MySQL/MariaDB in production; SQLite in unit tests. Timestamps are UTC strings built in PHP. */
final class Db
{
    private static ?Db $inst = null;
    public PDO $pdo;
    public string $driver;

    public function __construct(PDO $pdo)
    {
        $this->pdo = $pdo;
        $this->driver = (string) $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
    }

    public static function get(): Db
    {
        if (self::$inst) return self::$inst;
        $c = Config::get();
        if ($c->str('DB_DSN') === '') throw new ApiError(503, 'NOT_CONFIGURED', 'The service is not configured yet.');
        $pdo = new PDO($c->str('DB_DSN'), $c->str('DB_USER'), $c->str('DB_PASS'), [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql') $pdo->exec("SET time_zone = '+00:00', sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
        return self::$inst = new Db($pdo);
    }

    public static function set(Db $d): void { self::$inst = $d; }

    public static function now(?int $ms = null): string
    {
        $ms ??= (int) floor(microtime(true) * 1000);
        return gmdate('Y-m-d H:i:s', intdiv($ms, 1000)) . '.' . str_pad((string) ($ms % 1000), 3, '0', STR_PAD_LEFT);
    }

    public static function ts(?string $s): ?int
    {
        if ($s === null) return null;
        $t = \DateTimeImmutable::createFromFormat('Y-m-d H:i:s.u', strlen($s) > 19 ? str_pad($s, 26, '0') : $s . '.000000', new \DateTimeZone('UTC'));
        return $t ? (int) ($t->format('U') * 1000 + (int) ($t->format('v'))) : null;
    }

    /** @param array<int|string,mixed> $p */
    public function q(string $sql, array $p = []): \PDOStatement
    {
        $st = $this->pdo->prepare($sql);
        $st->execute($p);
        return $st;
    }

    /** @param array<int|string,mixed> $p @return array<string,mixed>|null */
    public function one(string $sql, array $p = []): ?array
    {
        $r = $this->q($sql, $p)->fetch();
        return $r === false ? null : $r;
    }

    /** @param array<int|string,mixed> $p @return array<int,array<string,mixed>> */
    public function all(string $sql, array $p = []): array { return $this->q($sql, $p)->fetchAll(); }

    /** @param array<int|string,mixed> $p */
    public function val(string $sql, array $p = []): mixed
    {
        $r = $this->q($sql, $p)->fetch(PDO::FETCH_NUM);
        return $r === false ? null : $r[0];
    }

    /** @param array<int|string,mixed> $p */
    public function exec(string $sql, array $p = []): int { return $this->q($sql, $p)->rowCount(); }

    /** @param array<string,mixed> $row */
    public function insert(string $table, array $row): void
    {
        $cols = array_keys($row);
        $this->q('INSERT INTO ' . $table . ' (' . implode(',', array_map(fn ($c) => "`$c`", $cols)) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')', array_values($row));
    }

    /** @param array<string,mixed> $set @param array<string,mixed> $where */
    public function update(string $table, array $set, array $where): int
    {
        $s = implode(',', array_map(fn ($c) => "`$c` = ?", array_keys($set)));
        $w = implode(' AND ', array_map(fn ($c) => "`$c` = ?", array_keys($where)));
        return $this->exec("UPDATE $table SET $s WHERE $w", [...array_values($set), ...array_values($where)]);
    }

    public function isDuplicate(\PDOException $e): bool
    {
        $c = (string) $e->getCode();
        return $c === '23000' || str_contains($e->getMessage(), 'UNIQUE') || str_contains($e->getMessage(), 'Duplicate');
    }

    /**
     * Run $fn in a transaction. $lock names a MySQL advisory lock taken first (serialises ledger/audit chains).
     * @template T @param callable():T $fn @return T
     */
    public function tx(callable $fn, ?string $lock = null): mixed
    {
        $locked = false;
        if ($lock !== null && $this->driver === 'mysql') {
            if ((int) $this->val('SELECT GET_LOCK(?, 10)', [$lock]) !== 1) throw new ApiError(503, 'BUSY', 'The service is busy. Try again.');
            $locked = true;
        }
        $nested = $this->pdo->inTransaction();
        try {
            if (!$nested) $this->pdo->beginTransaction();
            $r = $fn();
            if (!$nested) $this->pdo->commit();
            return $r;
        } catch (\Throwable $e) {
            if (!$nested && $this->pdo->inTransaction()) $this->pdo->rollBack();
            throw $e;
        } finally {
            if ($locked) $this->q('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }

    public static function uuid(): string
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        $h = bin2hex($b);
        return sprintf('%s-%s-%s-%s-%s', substr($h, 0, 8), substr($h, 8, 4), substr($h, 12, 4), substr($h, 16, 4), substr($h, 20));
    }
}
