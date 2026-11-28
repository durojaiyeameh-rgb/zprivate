<?php
declare(strict_types=1);

// Minimal PSR-4 autoloader: Zg\Foo\Bar -> src/Foo/Bar.php
spl_autoload_register(static function (string $class): void {
    if (strncmp($class, 'Zg\\', 3) !== 0) return;
    $file = __DIR__ . '/src/' . str_replace('\\', '/', substr($class, 3)) . '.php';
    if (is_file($file)) require $file;
});

mb_internal_encoding('UTF-8');
date_default_timezone_set('UTC');
