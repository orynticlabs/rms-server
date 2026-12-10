import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface RefundInput {
  amount: number;
  reason: string;
}

const REFUND = 'payments:refund';

/**
 * Listing a bill's payments is a read, open to any signed-in staff (same reasoning as every
 * other read in this codebase). Refunding is gated by `payments:refund` — the market research
 * (see the plan) found every surveyed POS treats a refund as a manager-approval action, same
 * precedent as `orders:void`. A refund is scoped to one Payment, not the whole Bill, so a
 * split-tender bill can have a single tender refunded without touching the others.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
    private readonly permissions: PermissionsService,
  ) {}

  async listPayments(tenantId: string, outletId: string, billId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.payment.findMany({ where: { outletId, billId }, include: { refunds: true }, orderBy: { createdAt: 'asc' } }),
    );
  }

  async refundPayment(tenantId: string, outletId: string, paymentId: string, refundedByUserId: string, input: RefundInput) {
    const reason = input.reason?.trim();
    if (!reason) throw new ApiException(400, 'REASON_REQUIRED', 'A refund reason is required.');
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      throw new ApiException(400, 'INVALID_AMOUNT', 'Refund amount must be greater than zero.');
    }
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(refundedByUserId, tenantId, outletId, REFUND);

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const payment = await tx.payment.findFirst({ where: { id: paymentId, outletId }, include: { refunds: true } });
      if (!payment) throw new ApiException(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');

      const alreadyRefunded = payment.refunds.reduce((sum, r) => sum + Number(r.amount), 0);
      const remaining = Number(payment.amount) - alreadyRefunded;
      if (input.amount > remaining + 0.01) {
        throw new ApiException(
          400,
          'REFUND_EXCEEDS_PAYMENT',
          `Only ${remaining.toFixed(2)} remains refundable on this payment.`,
        );
      }

      return tx.refund.create({
        data: { outletId, paymentId, amount: input.amount, reason, refundedByUserId },
      });
    });
  }
}
