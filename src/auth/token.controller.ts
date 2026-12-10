import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { DeviceKind } from '../../generated/prisma-auth/index.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { CredentialsService } from './credentials.service.js';
import { ACCESS_TOKEN_TTL_S, TokenService } from './token.service.js';

interface TokenLoginBody {
  email?: unknown;
  password?: unknown;
  deviceId?: unknown;
  deviceKind?: unknown;
  deviceLabel?: unknown;
}

interface RefreshBody {
  refreshToken?: unknown;
}

const DEVICE_KINDS = new Set<string>(['desktop_pos', 'web', 'mobile']);

/**
 * JWT + refresh token auth — the Electron/API-client strategy, additive alongside the web
 * admin's cookie session (AuthController). See the plan's "dual auth" decision: this never
 * replaces restro_session for the web.
 */
@Controller('auth/token')
export class TokenController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: TokenLoginBody, @Req() req: Request) {
    const ip =
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim() ||
      (req.headers['x-real-ip'] as string | undefined) ||
      'unknown-client';

    const found = await this.credentials.verify(body?.email, body?.password, ip);

    const kind =
      typeof body?.deviceKind === 'string' && DEVICE_KINDS.has(body.deviceKind)
        ? (body.deviceKind as DeviceKind)
        : DeviceKind.desktop_pos;
    const deviceId = await this.tokens.resolveDevice(
      found.id,
      typeof body?.deviceId === 'string' ? body.deviceId : undefined,
      kind,
      typeof body?.deviceLabel === 'string' ? body.deviceLabel : undefined,
    );

    const accessToken = this.tokens.signAccessToken({
      id: found.id,
      tenantId: found.tenantId,
      name: found.name,
      email: found.email,
    });
    const refreshToken = await this.tokens.issueRefreshToken(found.id, deviceId);

    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_S,
      deviceId,
      user: { id: found.id, tenantId: found.tenantId, name: found.name, email: found.email },
    };
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() body: RefreshBody) {
    if (typeof body?.refreshToken !== 'string' || !body.refreshToken) {
      throw new ApiException(400, 'INVALID_REFRESH_TOKEN', 'Missing refresh token.');
    }
    const rotated = await this.tokens.rotateRefreshToken(body.refreshToken);
    if (!rotated) {
      throw new ApiException(401, 'UNAUTHORIZED', 'Refresh token is invalid, expired, or revoked.');
    }
    const accessToken = this.tokens.signAccessToken(rotated.user);
    return {
      accessToken,
      refreshToken: rotated.refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_S,
      user: rotated.user,
    };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Body() body: RefreshBody) {
    if (typeof body?.refreshToken === 'string' && body.refreshToken) {
      await this.tokens.revokeRefreshToken(body.refreshToken);
    }
    return undefined;
  }
}
