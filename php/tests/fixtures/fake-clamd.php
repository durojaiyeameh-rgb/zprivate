<?php
// Test double speaking the clamd wire protocol over a UNIX socket (zPING / zVERSION / zINSTREAM). NOT ClamAV: recognises only the EICAR test string.
$sock = $argv[1]; @unlink($sock);
$srv = stream_socket_server('unix://' . $sock, $e, $m); if (!$srv) exit(1);
while ($c = @stream_socket_accept($srv, 20)) {
    $cmd = ''; while (($ch = fread($c, 1)) !== false && $ch !== '' && $ch !== "\0") $cmd .= $ch;
    if ($cmd === 'zPING') fwrite($c, "PONG\0");
    elseif ($cmd === 'zVERSION') fwrite($c, 'ClamAV 1.4.0/27999/' . gmdate('D M j H:i:s Y') . "\0");
    elseif ($cmd === 'zINSTREAM') {
        $data = '';
        while (true) { $len = fread($c, 4); if (strlen($len) < 4) break; $n = unpack('N', $len)[1]; if ($n === 0) break; $left = $n; while ($left > 0) { $b = fread($c, $left); if ($b === '' || $b === false) break 2; $data .= $b; $left -= strlen($b); } }
        fwrite($c, (str_contains($data, 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? 'stream: Eicar-Signature FOUND' : 'stream: OK') . "\0");
    }
    fclose($c);
}
