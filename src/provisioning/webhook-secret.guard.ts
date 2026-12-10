import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ApiException } from '../common/envelope/api.exception.js';

/**
 * Service-to-service guard for provisioning calls. Accepts EITHER of two independent secrets,
 * never commingled:
 * - `RESTAURANT_CAFE_WEBHOOK_SECRET` / `x-restaurant-cafe-webhook-secret` — orynticlabs-web's
 *   existing "Register restaurant-cafe client" flow (Catalog 360). Status codes (503
 *   unconfigured, 401 mismatch) mirror the now-superseded restaurant-cafe-frontend/
 *   API_INTEGRATION.md webhook spec's convention. orynticlabs-web already has a heavily-used
 *   `CATALOG_WEBHOOK_SECRET` for its own integration with the separate `catalog` storefront
 *   (~15 routes); reusing that here would commingle two unrelated trust relationships.
 * - `CONSOLE_SERVICE_TOKEN` / `x-console-service-token` — Catalog Console's own, separate
 *   credential (Phase 2 of the Console re-architecture), kept distinct from the secret above for
 *   exactly the same reason: two different callers, two different trust relationships.
 */
@Injectable()
export class WebhookSecretGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const webConfigured = process.env.RESTAURANT_CAFE_WEBHOOK_SECRET;
    const consoleConfigured = process.env.CONSOLE_SERVICE_TOKEN;
    if (!webConfigured && !consoleConfigured) {
      throw new ApiException(503, 'NOT_CONFIGURED', 'No provisioning service secret is set.');
    }

    const request = context.switchToHttp().getRequest<Request>();
    const webProvided = request.headers['x-restaurant-cafe-webhook-secret'];
    if (webConfigured && webProvided === webConfigured) return true;

    const consoleProvided = request.headers['x-console-service-token'];
    if (consoleConfigured && consoleProvided === consoleConfigured) return true;

    throw new ApiException(401, 'UNAUTHORIZED', 'Invalid webhook secret.');
  }
}
