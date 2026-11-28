<?php
declare(strict_types=1);
namespace Zg;

/** Applies migrations/NNN_name.sql in order, once each. MySQL uses GET_LOCK so concurrent boots cannot double-apply. */
final class Migrator
{
    /** @return array<int,string> applied file names */
    public static function run(string $dir): array
    {
        $db = Db::get();
        $db->exec('CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(190) NOT NULL PRIMARY KEY, appliedAt VARCHAR(30) NOT NULL)');
        $files = glob($dir . '/*.sql') ?: [];
        sort($files);
        $applied = [];
        if ($db->driver === 'mysql') $db->val("SELECT GET_LOCK('zg_migrate', 30)");
        try {
            $done = array_column($db->all('SELECT name FROM schema_migrations'), 'name');
            foreach ($files as $f) {
                $name = basename($f);
                if (in_array($name, $done, true)) continue;
                $sql = (string) file_get_contents($f);
                if ($db->driver === 'sqlite') $sql = self::toSqlite($sql);
                foreach (self::split($sql) as $stmt) $db->pdo->exec($stmt);
                $db->insert('schema_migrations', ['name' => $name, 'appliedAt' => Db::now()]);
                $applied[] = $name;
            }
        } finally {
            if ($db->driver === 'mysql') $db->val("SELECT RELEASE_LOCK('zg_migrate')");
        }
        return $applied;
    }

    /** @return array<int,string> */
    private static function split(string $sql): array
    {
        $sql = preg_replace('/^\s*--.*$/m', '', $sql) ?? $sql;
        return array_values(array_filter(array_map('trim', explode(";\n", $sql)), fn ($s) => $s !== '' && $s !== ';'));
    }

    /** Test-only: translate the restricted MySQL DDL dialect used by our migrations to SQLite. */
    public static function toSqlite(string $sql): string
    {
        $sql = preg_replace('/\)\s*ENGINE=[^;]*;/i', ');', $sql) ?? $sql;
        $sql = preg_replace('/\b(CHAR|VARCHAR)\(\d+\)/i', 'TEXT', $sql) ?? $sql;
        $sql = preg_replace('/\b(LONGTEXT|MEDIUMTEXT|JSON|DATETIME\(3\)|DATETIME)\b/i', 'TEXT', $sql) ?? $sql;
        $sql = preg_replace('/\b(BIGINT|TINYINT\(1\)|TINYINT|SMALLINT|INT)\b(\s+UNSIGNED)?/i', 'INTEGER', $sql) ?? $sql;
        $sql = preg_replace('/\s+CHARACTER SET \w+( COLLATE \w+)?/i', '', $sql) ?? $sql;
        // UNIQUE KEY name (cols) -> UNIQUE (cols); KEY name (cols) -> hoisted CREATE INDEX
        $sql = preg_replace('/UNIQUE KEY\s+\w+\s*\(/i', 'UNIQUE (', $sql) ?? $sql;
        $idx = [];
        $sql = preg_replace_callback('/CREATE TABLE (\w+) \((.*?)\n\);/s', function ($m) use (&$idx) {
            $lines = array_map('rtrim', explode("\n", $m[2]));
            $keep = [];
            foreach ($lines as $l) {
                if (preg_match('/^\s*KEY\s+(\w+)\s*\(([^)]*)\),?$/i', $l, $k)) { $idx[] = "CREATE INDEX {$k[1]} ON {$m[1]} ({$k[2]});"; continue; }
                $keep[] = $l;
            }
            $body = rtrim(implode("\n", $keep), ", \n");
            return "CREATE TABLE {$m[1]} (\n$body\n);";
        }, $sql) ?? $sql;
        return $sql . "\n" . implode("\n", $idx);
    }
}
