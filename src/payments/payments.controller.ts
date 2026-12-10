import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { CashierShiftsService } from './cashier-shifts.service.js';
import { PaymentsService } from './payments.service.js';

@Controller()
@UseGuards(CombinedAuthGuard)
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly shifts: CashierShiftsService,
  ) {}

  // --- Payments / refunds -----------------------------------------------------------------

  @Get('outlets/:outletId/bills/:billId/payments')
  listPayments(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('billId') billId: string) {
    return this.payments.listPayments(user.tenantId, outletId, billId);
  }

  @Post('outlets/:outletId/payments/:id/refund')
  refundPayment(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    if (typeof body?.amount !== 'number' || typeof body?.reason !== 'string') {
      throw new ApiException(400, 'INVALID_INPUT', 'amount (number) and reason (string) are required.');
    }
    return this.payments.refundPayment(user.tenantId, outletId, id, user.id, body as never);
  }

  // --- Cashier shifts ------------------------------------------------------------------------

  @Get('outlets/:outletId/cashier-shifts/current')
  getCurrentShift(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.shifts.getCurrentShift(user.tenantId, outletId, user.id);
  }

  @Post('outlets/:outletId/cashier-shifts/open')
  openShift(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: Record<string, unknown>) {
    if (typeof body?.openingFloat !== 'number') {
      throw new ApiException(400, 'INVALID_INPUT', 'openingFloat (number) is required.');
    }
    return this.shifts.openShift(user.tenantId, outletId, user.id, body as never);
  }

  @Post('outlets/:outletId/cashier-shifts/:id/close')
  closeShift(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    if (typeof body?.closingCash !== 'number') {
      throw new ApiException(400, 'INVALID_INPUT', 'closingCash (number) is required.');
    }
    return this.shifts.closeShift(user.tenantId, outletId, id, user.id, body as never);
  }
}
