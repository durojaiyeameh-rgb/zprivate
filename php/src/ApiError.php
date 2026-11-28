<?php
declare(strict_types=1);
namespace Zg;

/** Error rendered as the unified envelope {"error":{"code","message","requestId","details"}}. */
final class ApiError extends \RuntimeException
{
    /** @param mixed $details */
    public function __construct(public int $status, public string $errCode, string $message, public mixed $details = null)
    {
        parent::__construct($message);
    }
}
