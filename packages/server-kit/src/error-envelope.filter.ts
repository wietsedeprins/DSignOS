import type { ErrorEnvelope } from '@dsignos/contracts';
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { REQUEST_ID_HEADER } from './request-id.js';

/** For the few errors that a client must tell apart from others with the same status. */
export class CodedException extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: HttpStatus,
  ) {
    super(message, status);
  }
}

/** Turns every error into the standard envelope. Unexpected errors are logged, not exposed. */
@Catch()
export class ErrorEnvelopeFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorEnvelopeFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const requestId = String(response.getHeader(REQUEST_ID_HEADER) ?? '');

    const status = statusOf(exception);
    const expected = status < 500;
    if (!expected) {
      const reason = exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(`${request.method} ${request.path} failed, request ${requestId}`, reason);
    }

    const body: ErrorEnvelope = {
      error: {
        code:
          exception instanceof CodedException ? exception.code : (HttpStatus[status] ?? 'ERROR'),
        message:
          expected && exception instanceof Error ? exception.message : 'Something went wrong.',
        requestId,
      },
    };
    response.status(status).json(body);
  }
}

function statusOf(exception: unknown): number {
  if (exception instanceof HttpException) return exception.getStatus();
  // Express middleware, such as the body parser, throws plain errors that carry a 4xx status.
  if (exception instanceof Error && 'status' in exception) {
    const { status } = exception;
    if (typeof status === 'number' && status >= 400 && status < 500) return status;
  }
  return HttpStatus.INTERNAL_SERVER_ERROR;
}
