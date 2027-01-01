<?php
declare(strict_types=1);

namespace BingoStudio;

/**
 * Thrown by Http::json() only when Http::$throwOnJson is enabled during PHPUnit tests.
 */
final class HttpResponseException extends \RuntimeException
{
    /** @var array<string, mixed> */
    public array $payload;
    public int $status;

    /**
     * @param array<string, mixed> $payload
     */
    public function __construct(int $status, array $payload)
    {
        $this->status = $status;
        $this->payload = $payload;
        parent::__construct((string)($payload['error'] ?? ('HTTP ' . $status)), $status);
    }
}
