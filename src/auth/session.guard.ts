import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ApiException } from '../common/envelope/api.exception.js';
import { SESSION_COOKIE, SessionService, type SessionUser } from './session.service.js';

export interface AuthedRequest extends Request {
  user: SessionUser;
}

/**
 * Port of orycms/lib/api.ts#requireUser(). Every module is available to any signed-in user —
 * plan-based feature gating was already removed from the frontend before this migration.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const token = request.cookies?.[SESSION_COOKIE] as string | undefined;
    const user = await this.sessions.getSessionUser(token);
    if (!user) throw new ApiException(401, 'UNAUTHORIZED', 'Please sign in.');
    (request as AuthedRequest).user = user;
    return true;
  }
}
