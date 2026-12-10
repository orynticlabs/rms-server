import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

interface ErrorBody {
  code: string;
  message: string;
}

/**
 * Turns any thrown exception into the `{success:false, error:{code,message}}` shape
 * (orycms/lib/api.ts#fail). ApiException bodies are used as-is; any other HttpException maps
 * its string/object response to a best-effort code; anything unexpected becomes a generic
 * 500 SERVER_ERROR — never leaks internals to the client, matching every existing route's
 * catch-all behavior.
 */
@Catch()
export class EnvelopeExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(EnvelopeExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const error: ErrorBody =
        typeof body === 'object' && body !== null && 'code' in body && 'message' in body
          ? { code: String((body as ErrorBody).code), message: String((body as ErrorBody).message) }
          : { code: statusCode(status), message: typeof body === 'string' ? body : exception.message };
      response.status(status).json({ success: false, error });
      return;
    }

    this.logger.error('Unhandled exception', exception instanceof Error ? exception.stack : exception);
    response
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json({ success: false, error: { code: 'SERVER_ERROR', message: 'Server error.' } });
  }
}

function statusCode(status: number): string {
  switch (status) {
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    case HttpStatus.BAD_REQUEST:
      return 'BAD_REQUEST';
    default:
      return 'ERROR';
  }
}
