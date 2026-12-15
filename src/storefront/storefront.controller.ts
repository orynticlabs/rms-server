import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiException } from '../common/envelope/api.exception.js';
import { RateLimitService } from '../rate-limit/rate-limit.service.js';
import { StorefrontService } from './storefront.service.js';

const ip = (req: Request) =>
  (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim() || (req.headers['x-real-ip'] as string | undefined) || req.ip || 'unknown';

/** Public, unauthenticated customer endpoints (website, menu, QR ordering, bookings). */
@Controller('public')
export class StorefrontController {
  constructor(
    private readonly storefront: StorefrontService,
    private readonly rateLimit: RateLimitService,
  ) {}

  private async limit(req: Request, bucket: string, max: number) {
    const r = await this.rateLimit.check(`public_${bucket}_${ip(req)}`, max, 10 * 60 * 1000);
    if (!r.allowed) throw new ApiException(429, 'RATE_LIMITED', `Too many requests. Please wait ${r.retryAfterSeconds ?? 60} seconds.`);
  }

  @Get('sites/:slug')
  getSite(@Param('slug') slug: string) {
    return this.storefront.getSite(slug);
  }

  @Get('outlets/:outletId/menu')
  getMenu(@Param('outletId') outletId: string) {
    return this.storefront.getMenu(outletId);
  }

  @Get('qr/:token')
  async resolveQr(@Param('token') token: string, @Req() req: Request) {
    await this.limit(req, 'qr', 120);
    return this.storefront.resolveQr(token);
  }

  @Get('qr/:token/tab')
  async getTab(@Param('token') token: string, @Req() req: Request) {
    await this.limit(req, 'qr', 120);
    return this.storefront.getTab(token);
  }

  @Post('qr/:token/requests')
  @HttpCode(201)
  async tableRequest(@Param('token') token: string, @Body() body: { kind?: unknown }, @Req() req: Request) {
    await this.limit(req, 'table_requests', 20);
    return this.storefront.tableRequest(token, body?.kind);
  }

  @Post('outlets/:outletId/orders')
  @HttpCode(201)
  async placeOrder(@Param('outletId') outletId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    await this.limit(req, 'orders', 20);
    return this.storefront.placeOrder(outletId, body ?? {});
  }

  @Post('outlets/:outletId/reservations')
  @HttpCode(201)
  async requestReservation(@Param('outletId') outletId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    await this.limit(req, 'reservations', 10);
    return this.storefront.requestReservation(outletId, body ?? {});
  }
}
