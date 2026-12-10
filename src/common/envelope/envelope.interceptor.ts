import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';

/**
 * Wraps every successful response in the `{success:true, data?}` envelope used by every
 * existing restaurant-cafe-frontend route (orycms/lib/api.ts#ok). Controllers return plain
 * data (or undefined for a no-body success like logout) — this interceptor does the wrapping,
 * so route handlers never construct the envelope themselves.
 */
@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      map((data) => (data === undefined ? { success: true } : { success: true, data })),
    );
  }
}
