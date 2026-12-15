import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';

/**
 * Port of restaurant-cafe-frontend/orycms/lib/session.ts, re-platformed onto the User/Session
 * models (Tenant/Outlet/RBAC redesign — see plan). No RLS on Session/User — identity layer, same
 * reasoning as the old schema's users/sessions tables. Cookie holds a random token; the database
 * stores only its sha256. Every request re-checks the session, so revocation takes effect
 * immediately.
 */
export interface SessionUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
}

export const SESSION_COOKIE = 'restro_session';
export const SESSION_MAX_AGE_S = 60 * 60 * 24 * 30; // 30 days — absolute lifetime
export const SESSION_IDLE_TIMEOUT_S = 30 * 60; // 30 minutes — inactivity lifetime

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class SessionService {
  constructor(private readonly prisma: AuthPrismaService) {}

  async createSession(userId: string, userAgent?: string | null): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.session.create({
      data: {
        tokenHash: hash(token),
        userId,
        expiresAt: new Date(Date.now() + SESSION_MAX_AGE_S * 1000),
        userAgent: userAgent ? userAgent.slice(0, 255) : null,
      },
    });
    return token;
  }

  cookieOptions() {
    return {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_MAX_AGE_S * 1000,
      sameSite: 'lax' as const,
    };
  }

  async getSessionUser(token: string | undefined): Promise<SessionUser | null> {
    try {
      if (!token || token.length > 128 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;

      const session = await this.prisma.session.findFirst({
        where: { tokenHash: hash(token), revokedAt: null, expiresAt: { gt: new Date() } },
        include: { user: true },
      });
      if (!session) return null;

      if (Date.now() - session.lastSeenAt.getTime() > SESSION_IDLE_TIMEOUT_S * 1000) {
        await this.prisma.session
          .update({ where: { id: session.id }, data: { revokedAt: new Date() } })
          .catch(() => {});
        return null;
      }

      if (Date.now() - session.lastSeenAt.getTime() > 10 * 60 * 1000) {
        void this.prisma.session
          .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
          .catch(() => {});
      }
      return {
        id: session.user.id,
        tenantId: session.user.tenantId,
        name: session.user.name,
        email: session.user.email,
      };
    } catch {
      return null;
    }
  }

  async revokeSession(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.prisma.session.updateMany({
      where: { tokenHash: hash(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
