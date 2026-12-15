import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import { DeviceKind } from '../../generated/prisma-auth/index.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';
import type { SessionUser } from './session.service.js';

export const ACCESS_TOKEN_TTL_S = 15 * 60; // 15 minutes
const REFRESH_TOKEN_TTL_S = 60 * 60 * 24 * 60; // 60 days — longer than the web cookie since a
// desktop POS shouldn't force a re-login every 30 days like the web admin does.
const REFRESH_IDLE_TIMEOUT_S = 30 * 60; // 30 minutes — inactivity lifetime, matching the web
// cookie session. Measured off `createdAt` rather than a separate lastUsedAt column: this chain
// rotates (revoke old, issue new) on every successful refresh, so the current token's `createdAt`
// already is the last-activity timestamp.

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export interface AccessTokenPayload {
  sub: string;
  tenantId: string;
}

/**
 * Second auth strategy (JWT + refresh), additive to the existing cookie Session — scoped to the
 * Electron desktop app and future API clients, per the plan's "dual auth" decision. The web
 * admin's cookie flow (session.service.ts) is untouched by this.
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly prisma: AuthPrismaService,
    private readonly jwt: JwtService,
  ) {}

  signAccessToken(user: SessionUser): string {
    const payload: AccessTokenPayload = { sub: user.id, tenantId: user.tenantId };
    return this.jwt.sign(payload, { expiresIn: ACCESS_TOKEN_TTL_S });
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    return this.jwt.verify<AccessTokenPayload>(token);
  }

  /** Reuses `deviceId` if it belongs to this user, otherwise registers a new Device. */
  async resolveDevice(
    userId: string,
    deviceId: string | undefined,
    kind: DeviceKind,
    label: string | undefined,
  ): Promise<string> {
    if (deviceId) {
      const existing = await this.prisma.device.findFirst({ where: { id: deviceId, userId } });
      if (existing) {
        await this.prisma.device.update({ where: { id: existing.id }, data: { lastSeenAt: new Date() } });
        return existing.id;
      }
    }
    const device = await this.prisma.device.create({
      data: { userId, kind, label: label ?? '', lastSeenAt: new Date() },
    });
    return device.id;
  }

  async issueRefreshToken(userId: string, deviceId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.refreshToken.create({
      data: {
        tokenHash: hash(token),
        userId,
        deviceId,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_S * 1000),
      },
    });
    return token;
  }

  /** Validates + rotates (revokes old, issues new) in one step — reuse invalidates the chain. */
  async rotateRefreshToken(
    rawToken: string,
  ): Promise<{ refreshToken: string; user: SessionUser } | null> {
    const existing = await this.prisma.refreshToken.findFirst({
      where: { tokenHash: hash(rawToken), revokedAt: null, expiresAt: { gt: new Date() } },
      include: { user: true },
    });
    if (!existing) return null;

    if (Date.now() - existing.createdAt.getTime() > REFRESH_IDLE_TIMEOUT_S * 1000) {
      await this.prisma.refreshToken
        .update({ where: { id: existing.id }, data: { revokedAt: new Date() } })
        .catch(() => {});
      return null;
    }

    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
    const refreshToken = await this.issueRefreshToken(existing.userId, existing.deviceId);
    return {
      refreshToken,
      user: {
        id: existing.user.id,
        tenantId: existing.user.tenantId,
        name: existing.user.name,
        email: existing.user.email,
      },
    };
  }

  async revokeRefreshToken(rawToken: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hash(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
