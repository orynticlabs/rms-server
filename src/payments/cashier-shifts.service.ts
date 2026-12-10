import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { computeShiftVariance } from './payments-math.js';

export interface OpenShiftInput {
  openingFloat: number;
}

export interface CloseShiftInput {
  closingCash: number;
}

/**
 * A simple opening-float / closing-count / variance record per outlet+user — no till hardware
 * (deferred, see the plan). Opening/closing your own shift is an everyday operational action,
 * open to any signed-in staff, same reasoning as createBill/settleBill — there's no separate
 * "cashier" role modeled, and gating this would lock staff out of their own shift. "One open
 * shift per outlet+user" is enforced check-then-create inside the transaction below; shifts are
 * opened once per cashier per day, not scanned concurrently like a table QR, so this doesn't
 * need Module 01's partial-unique-index race guarantee.
 */
@Injectable()
export class CashierShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
  ) {}

  async getCurrentShift(tenantId: string, outletId: string, userId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.cashierShift.findFirst({ where: { outletId, openedByUserId: userId, status: 'open' } }),
    );
  }

  async openShift(tenantId: string, outletId: string, userId: string, input: OpenShiftInput) {
    if (!Number.isFinite(input.openingFloat) || input.openingFloat < 0) {
      throw new ApiException(400, 'INVALID_AMOUNT', 'openingFloat must be zero or more.');
    }
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const existing = await tx.cashierShift.findFirst({ where: { outletId, openedByUserId: userId, status: 'open' } });
      if (existing) throw new ApiException(409, 'SHIFT_ALREADY_OPEN', 'You already have an open shift at this outlet.');
      return tx.cashierShift.create({ data: { outletId, openedByUserId: userId, openingFloat: input.openingFloat } });
    });
  }

  async closeShift(tenantId: string, outletId: string, shiftId: string, userId: string, input: CloseShiftInput) {
    if (!Number.isFinite(input.closingCash) || input.closingCash < 0) {
      throw new ApiException(400, 'INVALID_AMOUNT', 'closingCash must be zero or more.');
    }
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const shift = await tx.cashierShift.findFirst({ where: { id: shiftId, outletId } });
      if (!shift) throw new ApiException(404, 'SHIFT_NOT_FOUND', 'Shift not found.');
      if (shift.status === 'closed') throw new ApiException(409, 'ALREADY_CLOSED', 'This shift is already closed.');
      if (shift.openedByUserId !== userId) {
        throw new ApiException(403, 'FORBIDDEN', 'Only the cashier who opened this shift can close it.');
      }

      // Cash this cashier personally took in (and refunded) during their own shift window —
      // other staff's concurrent shifts at the same outlet are deliberately excluded, each
      // cashier's drawer is accounted for independently.
      const [cashPaymentsAgg, cashRefundsAgg] = await Promise.all([
        tx.payment.aggregate({
          _sum: { amount: true },
          where: { outletId, method: 'cash', receivedByUserId: userId, createdAt: { gte: shift.openedAt } },
        }),
        tx.refund.aggregate({
          _sum: { amount: true },
          where: {
            outletId,
            refundedByUserId: userId,
            createdAt: { gte: shift.openedAt },
            payment: { method: 'cash' },
          },
        }),
      ]);

      const { expectedCash, variance } = computeShiftVariance(
        Number(shift.openingFloat),
        Number(cashPaymentsAgg._sum.amount ?? 0),
        Number(cashRefundsAgg._sum.amount ?? 0),
        input.closingCash,
      );

      return tx.cashierShift.update({
        where: { id: shiftId },
        data: {
          status: 'closed',
          closedByUserId: userId,
          closingCash: input.closingCash,
          expectedCash,
          variance,
          closedAt: new Date(),
        },
      });
    });
  }
}
