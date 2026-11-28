import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ActivationGateClosedError } from '../../modules/policy/activation-gate.service';
import { PaymentsDisabledError } from '../../modules/payments/payment-provider';

export interface ErrorBody {
  error: { code: string; message: string; requestId?: string; details?: unknown };
}

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE',
  429: 'RATE_LIMITED',
};

/**
 * One error envelope for the whole API. Internals (stack traces, SQL, driver messages) never reach clients;
 * they are logged with the request id instead.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    const requestId = req.id !== undefined ? String(req.id) : undefined;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'Something went wrong. Please try again.';
    let details: unknown;

    if (exception instanceof ActivationGateClosedError) {
      status = HttpStatus.FORBIDDEN;
      code = 'ACTIVATION_GATE_CLOSED';
      message = 'This capability is not currently available.';
      details = { gate: exception.gate };
    } else if (exception instanceof PaymentsDisabledError) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'PAYMENTS_DISABLED';
      message = 'Payments are not available yet.';
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_CODES[status] ?? 'HTTP_ERROR';
      const body = exception.getResponse();
      if (typeof body === 'string') message = body;
      else if (body && typeof body === 'object') {
        const b = body as { message?: string | string[]; code?: string; error?: string };
        if (Array.isArray(b.message)) {
          message = 'Validation failed';
          code = 'VALIDATION_FAILED';
          details = b.message;
        } else if (b.message) message = b.message;
        if (b.code) code = b.code;
      }
    } else if (isPrismaKnown(exception)) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        code = 'CONFLICT';
        message = 'That value is already in use.';
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        code = 'NOT_FOUND';
        message = 'Not found.';
      }
    }

    if (code === 'INTERNAL_ERROR') {
      this.log.error({ requestId, err: exception instanceof Error ? { message: exception.message, stack: exception.stack } : exception }, 'Unhandled error');
    }

    const body: ErrorBody = { error: { code, message, requestId, ...(details !== undefined ? { details } : {}) } };
    res.status(status).json(body);
  }
}

function isPrismaKnown(e: unknown): e is { code: string } {
  return !!e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string' && /^P\d{4}$/.test((e as { code: string }).code);
}
