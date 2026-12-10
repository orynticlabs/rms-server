import { HttpException } from '@nestjs/common';

/**
 * Mirrors orycms/lib/api.ts#fail(status, code, message) — thrown by route handlers/services,
 * turned into the `{success:false, error:{code,message}}` envelope by EnvelopeExceptionFilter.
 */
export class ApiException extends HttpException {
  constructor(status: number, code: string, message: string) {
    super({ code, message }, status);
  }
}
