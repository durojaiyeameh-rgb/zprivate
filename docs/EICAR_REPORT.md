# EICAR / malware test report (2026-11-29)

**Result: pipeline logic verified with test doubles; real ClamAV NOT verified (not installed).**

| Test (php/tests/MalwareTest.php) | Result |
|---|---|
| Clean JPEG scanned, re-encoded, released READY | pass (clamscan-contract double) |
| JPEG + EICAR string → INFECTED, QUARANTINED, bytes securely deleted, scan event with signature, cannot be submitted for publication | pass |
| SVG/ZIP/PHP/HTML/EXE uploads rejected at the door | pass |
| Undecodable "image" held back even if scanner says clean | pass |
| No scanner → stays UPLOADED; engine error → stays UPLOADED, attempts counted, SCAN_FAILED after 5 | pass |
| Stale signatures → blocked | pass |
| clamd over local UNIX socket (protocol stub): clean passes, EICAR detected, socket gone → fail closed | pass |
| Quarantined asset not deliverable via signed URL; admin dashboard staff-only, honest counts | pass |

The EICAR string is the harmless industry-standard antivirus test string. To finish verification: install ClamAV (clamd + freshclam) on a host you control, set `MEDIA_CLAMD_SOCKET` (or `MEDIA_SCANNER_BIN`), upload an EICAR-bearing JPEG as a creator and confirm Admin → Malware security shows INFECTED and the file is not retrievable.
