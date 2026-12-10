import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import type { Request } from 'express';
import { ApiException } from '../common/envelope/api.exception.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';

export interface ApiCredentialContext {
  tenantId: string;
  scopes: string[];
}

export interface ApiCredentialRequest extends Request {
  apiCredential: ApiCredentialContext;
}

/**
 * Guards the Frontstore API (src/frontstore) — a small, dedicated, customer-facing surface,
 * never the staff-facing API. Looks up `ApiCredential` by the SHA-256 hash of `x-api-key` on the
 * plain client (no RLS — see the model's own schema comment: this is the same "bootstrap before
 * tenant is known" case `User.email` lookup already solves). Deliberately returns the same 401
 * for every failure reason (missing/not found/revoked/expired) — no information leak about why.
 */
@Injectable()
export class ApiCredentialGuard implements CanActivate {
  constructor(private readonly prisma: AuthPrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const apiKey = request.headers['x-api-key'];
    if (typeof apiKey !== 'string' || !apiKey) {
      throw new ApiException(401, 'UNAUTHORIZED', 'Missing x-api-key.');
    }

    const tokenHash = createHash('sha256').update(apiKey).digest('hex');
    const credential = await this.prisma.apiCredential.findUnique({ where: { tokenHash } });

    if (
      !credential ||
      credential.status !== 'active' ||
      (credential.expiresAt && credential.expiresAt < new Date())
    ) {
      throw new ApiException(401, 'UNAUTHORIZED', 'Invalid API key.');
    }

    this.prisma.apiCredential.update({ where: { tokenHash }, data: { lastUsedAt: new Date() } }).catch(() => {});

    (request as ApiCredentialRequest).apiCredential = { tenantId: credential.tenantId, scopes: credential.scopes };
    return true;
  }
}
