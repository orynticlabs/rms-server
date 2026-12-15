import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';
import { CredentialsService } from './credentials.service.js';
import { SESSION_COOKIE, SessionService } from './session.service.js';

interface LoginBody {
  email?: unknown;
  password?: unknown;
}

/** Port of app/api/auth/{login,logout,me}/route.ts. Cookie contract must stay byte-identical. */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly sessions: SessionService,
    private readonly prisma: AuthPrismaService,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: LoginBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ip =
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim() ||
      (req.headers['x-real-ip'] as string | undefined) ||
      'unknown-client';

    const found = await this.credentials.verify(body?.email, body?.password, ip);

    const token = await this.sessions.createSession(
      found.id,
      req.headers['user-agent'] as string | undefined,
    );
    res.cookie(SESSION_COOKIE, token, this.sessions.cookieOptions());
    return { user: { id: found.id, name: found.name, email: found.email } };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    await this.sessions.revokeSession(token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return undefined;
  }

  /** The single session source for the admin UI: who is signed in, their profile, and their
   * real RBAC roles + permission keys (union across all outlets they're assigned to). */
  @Get('me')
  async me(@Req() req: Request) {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    const sessionUser = await this.sessions.getSessionUser(token);
    if (!sessionUser) return { user: null, roles: [], permissions: [] };
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: sessionUser.id },
      include: {
        tenant: { select: { businessName: true } },
        outletRoles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
      },
    });
    const roles = [...new Set(user.outletRoles.map((r) => r.role.name))];
    const permissions = [...new Set(user.outletRoles.flatMap((r) => r.role.permissions.map((p) => p.permission.key)))];
    return {
      user: {
        id: user.id,
        tenantId: user.tenantId,
        businessName: user.tenant.businessName,
        name: user.name,
        email: user.email,
        phone: user.phone,
        jobTitle: user.jobTitle,
        bio: user.bio,
        avatarUrl: user.avatarUrl,
        country: user.country,
        displayId: user.displayId,
      },
      roles,
      permissions,
    };
  }
}
