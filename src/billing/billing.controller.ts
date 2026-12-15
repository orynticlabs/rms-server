import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { BillingRulesService } from './billing-rules.service.js';
import { BillingService } from './billing.service.js';

const MANAGE = 'billing:manage';

@Controller()
@UseGuards(CombinedAuthGuard)
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly rules: BillingRulesService,
    private readonly permissions: PermissionsService,
  ) {}

  // --- Bills -----------------------------------------------------------------------------------

  @Get('outlets/:outletId/bills')
  listBills(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.billing.listBills(user.tenantId, outletId);
  }

  /** range: "today" | "7d" | "30d" — days of history to summarize. Defaults to 1 (today). */
  @Get('outlets/:outletId/reports/summary')
  getReportSummary(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Query('range') range?: string) {
    const days = range === '30d' ? 30 : range === '7d' ? 7 : 1;
    return this.billing.getSummary(user.tenantId, outletId, days);
  }

  @Get('outlets/:outletId/bills/:id')
  getBill(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('id') id: string) {
    return this.billing.getBill(user.tenantId, outletId, id);
  }

  @Post('outlets/:outletId/bills')
  createBill(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: Record<string, unknown>) {
    if (!body?.tableSessionId && !(Array.isArray(body?.orderIds) && body.orderIds.length)) {
      throw new ApiException(400, 'INVALID_INPUT', 'tableSessionId or orderIds is required.');
    }
    return this.billing.createBill(user.tenantId, outletId, user.id, body as never);
  }

  @Post('outlets/:outletId/bills/:id/void')
  voidBill(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('id') id: string) {
    return this.billing.voidBill(user.tenantId, outletId, id);
  }

  // --- Payments (Module 02 Phase 5) — settling a bill is an everyday staff action ("take the
  // payment"), same open-to-any-signed-in-staff reasoning as createBill above; only refunding
  // (PaymentsController) is permission-gated, matching orders:void's precedent. ------------

  @Post('outlets/:outletId/bills/:id/settle')
  settleBill(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    if (!Array.isArray(body?.payments) || body.payments.length === 0) {
      throw new ApiException(400, 'INVALID_INPUT', 'payments (a non-empty array) is required.');
    }
    for (const payment of body.payments as Record<string, unknown>[]) {
      if (
        typeof payment?.method !== 'string' ||
        !['cash', 'card', 'upi', 'wallet', 'other'].includes(payment.method) ||
        typeof payment?.amount !== 'number'
      ) {
        throw new ApiException(400, 'INVALID_INPUT', 'Each payment needs a valid method and a numeric amount.');
      }
    }
    return this.billing.settleBill(user.tenantId, outletId, id, user.id, body.payments as never);
  }

  // --- Tax / service-charge config (gated — financial config) ------------------------------

  @Get('tenants/current/tax-rules')
  listTaxRules(@CurrentUser() user: SessionUser) {
    return this.rules.listTaxRules(user.tenantId);
  }

  @Post('tax-rules')
  async createTaxRule(@CurrentUser() user: SessionUser, @Body() body: Record<string, unknown>) {
    await this.permissions.assertAnyOutletPermission(user.id, user.tenantId, MANAGE);
    if (typeof body?.name !== 'string' || typeof body?.cgstRatePercent !== 'number' || typeof body?.sgstRatePercent !== 'number') {
      throw new ApiException(400, 'INVALID_INPUT', 'name, cgstRatePercent and sgstRatePercent are required.');
    }
    return this.rules.createTaxRule(user.tenantId, body as never);
  }

  @Get('tenants/current/service-charge-rules')
  listServiceChargeRules(@CurrentUser() user: SessionUser) {
    return this.rules.listServiceChargeRules(user.tenantId);
  }

  @Post('service-charge-rules')
  async createServiceChargeRule(@CurrentUser() user: SessionUser, @Body() body: Record<string, unknown>) {
    await this.permissions.assertAnyOutletPermission(user.id, user.tenantId, MANAGE);
    if (typeof body?.name !== 'string' || typeof body?.ratePercent !== 'number') {
      throw new ApiException(400, 'INVALID_INPUT', 'name and ratePercent are required.');
    }
    return this.rules.createServiceChargeRule(user.tenantId, body as never);
  }
}
