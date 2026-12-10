import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ApiException } from '../common/envelope/api.exception.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';
import type { AuthedRequest } from './session.guard.js';
import { TokenService } from './token.service.js';

/** Guards Electron/API endpoints via `Authorization: Bearer <accessToken>` — the JWT counterpart
 * to SessionGuard. Looks the user up fresh (not just trusting the JWT payload) so a suspended
 * user is rejected immediately rather than waiting for the 15-minute access token to expire. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly prisma: AuthPrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new ApiException(401, 'UNAUTHORIZED', 'Missing bearer token.');

    let payload;
    try {
      payload = this.tokens.verifyAccessToken(token);
    } catch {
      throw new ApiException(401, 'UNAUTHORIZED', 'Invalid or expired token.');
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.status !== 'active') {
      throw new ApiException(401, 'UNAUTHORIZED', 'Account is not active.');
    }

    (request as AuthedRequest).user = {
      id: user.id,
      tenantId: user.tenantId,
      name: user.name,
      email: user.email,
    };
    return true;
  }
}
