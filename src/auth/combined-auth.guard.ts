import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { SessionGuard } from './session.guard.js';

/**
 * Module 01 (Floor Plan + Table Management) and anything else both the web admin (cookie) and
 * Electron (Bearer JWT) must reach through the same endpoints — neither existing guard alone
 * covers both. Tries the cookie session first (cheaper, no JWT verify), falls back to the
 * bearer token. Delegates to the two existing guards rather than reimplementing either.
 */
@Injectable()
export class CombinedAuthGuard implements CanActivate {
  constructor(
    private readonly sessionGuard: SessionGuard,
    private readonly jwtAuthGuard: JwtAuthGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      return await this.sessionGuard.canActivate(context);
    } catch {
      // No valid cookie session — fall back to a bearer token before giving up.
    }
    try {
      return await this.jwtAuthGuard.canActivate(context);
    } catch {
      throw new ApiException(401, 'UNAUTHORIZED', 'Please sign in.');
    }
  }
}
