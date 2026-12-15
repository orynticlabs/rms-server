import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import type { PaymentMethod } from '../../generated/prisma-business/index.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { TableSessionsService } from '../floor-plan/table-sessions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { computeBillTotals } from './billing-math.js';
import { BillingRulesService } from './billing-rules.service.js';
import { evaluateSettlement } from '../payments/payments-math.js';

export interface CreateBillInput {
  tableSessionId?: string;
  orderIds?: string[];
  discountType?: 'flat' | 'percent';
  discountValue?: number;
}

export interface SettleTenderInput {
  method: PaymentMethod;
  amount: number;
  reference?: string;
}

const BILL_INCLUDE = { orders: { include: { items: { include: { modifiers: true } } } } };

/**
 * One Bill aggregates every not-yet-billed Order either on one TableSession (dine-in, multiple
 * rounds) or an explicit list of orderIds (takeaway/delivery, no session). The actual
 * subtotal->discount->service-charge->GST arithmetic lives in `billing-math.ts` as a pure
 * function — this service's job is just resolving which orders/rates feed into it and
 * persisting the result, never recomputing the math inline.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
    private readonly rules: BillingRulesService,
    private readonly tableSessions: TableSessionsService,
  ) {}

  async getBill(tenantId: string, outletId: string, billId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const bill = await this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.bill.findFirst({ where: { id: billId, outletId }, include: BILL_INCLUDE }),
    );
    if (!bill) throw new ApiException(404, 'BILL_NOT_FOUND', 'Bill not found.');
    return bill;
  }

  async listBills(tenantId: string, outletId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.bill.findMany({ where: { outletId }, orderBy: { createdAt: 'desc' }, include: BILL_INCLUDE }),
    );
  }

  /** Was computed client-side in rms-web's /admin/insights (reduce over raw listBills() output)
   * — moved here per the frontend/backend architecture audit: "sales" and "top items" are
   * business decisions (what counts as revenue, how items rank), not presentation, so they
   * belong in the backend. The frontend now only renders this pre-computed result. Revenue is
   * always paid Bill.grandTotal (post-tax, what the business actually collected), never raw
   * Order.subtotal — same reasoning the old /admin/insights comment gave. */
  async getSummary(tenantId: string, outletId: string, days: number) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const cutoff = new Date(Date.now() - days * 86_400_000);

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const paidBills = await tx.bill.findMany({
        where: { outletId, status: 'paid', paidAt: { gte: cutoff } },
        orderBy: { paidAt: 'desc' },
        include: BILL_INCLUDE,
      });

      const totalSales = paidBills.reduce((sum, b) => sum + Number(b.grandTotal), 0);
      const orderCount = paidBills.reduce((sum, b) => sum + b.orders.length, 0);
      const itemQty = new Map<string, number>();
      for (const b of paidBills) {
        for (const o of b.orders) {
          for (const i of o.items) {
            if (i.status === 'voided') continue;
            itemQty.set(i.productName, (itemQty.get(i.productName) ?? 0) + i.quantity);
          }
        }
      }
      const topItems = [...itemQty.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([name, qty]) => ({ name, qty }));

      return {
        totalSales,
        orderCount,
        averageOrderValue: orderCount > 0 ? totalSales / orderCount : 0,
        topItems,
        recentBills: paidBills.slice(0, 10).map((b) => ({ id: b.id, grandTotal: Number(b.grandTotal), paidAt: b.paidAt, createdAt: b.createdAt })),
      };
    });
  }

  async createBill(tenantId: string, outletId: string, createdByUserId: string, input: CreateBillInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const orders = input.tableSessionId
        ? await tx.order.findMany({
            where: { outletId, tableSessionId: input.tableSessionId, status: { notIn: ['billed', 'cancelled'] } },
          })
        : await tx.order.findMany({
            where: { outletId, id: { in: input.orderIds ?? [] }, status: { notIn: ['billed', 'cancelled'] } },
          });

      if (orders.length === 0) throw new ApiException(400, 'NO_BILLABLE_ORDERS', 'No unbilled orders found to bill.');

      const subtotal = orders.reduce((sum, o) => sum + Number(o.subtotal), 0);
      const rates = await this.rules.getActiveRates(tenantId, tx);

      const totals = computeBillTotals({
        subtotal,
        discountType: input.discountType,
        discountValue: input.discountValue,
        ...rates,
      });

      const bill = await tx.bill.create({
        data: {
          outletId,
          tableSessionId: input.tableSessionId,
          createdByUserId,
          subtotal: totals.subtotal,
          discountType: input.discountType,
          discountValue: input.discountValue,
          discountAmount: totals.discountAmount,
          serviceChargeRatePercent: rates.serviceChargeRatePercent,
          serviceChargeAmount: totals.serviceChargeAmount,
          cgstRatePercent: rates.cgstRatePercent,
          sgstRatePercent: rates.sgstRatePercent,
          cgstAmount: totals.cgstAmount,
          sgstAmount: totals.sgstAmount,
          grandTotal: totals.grandTotal,
        },
      });

      await tx.order.updateMany({
        where: { id: { in: orders.map((o) => o.id) } },
        data: { billId: bill.id, status: 'billed' },
      });
      // Billed is a terminal state reached only through this path — log it in the same history
      // table Phase 2 already uses for every other status change, for one consistent audit trail.
      await tx.orderStatusHistory.createMany({
        data: orders.map((o) => ({ orderId: o.id, status: 'billed' as const, changedByUserId: createdByUserId })),
      });

      return tx.bill.findUniqueOrThrow({ where: { id: bill.id }, include: BILL_INCLUDE });
    });
  }

  async voidBill(tenantId: string, outletId: string, billId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const bill = await tx.bill.findFirst({ where: { id: billId, outletId } });
      if (!bill) throw new ApiException(404, 'BILL_NOT_FOUND', 'Bill not found.');
      if (bill.status !== 'open') throw new ApiException(409, 'BILL_FINALIZED', 'Only an open bill can be voided.');
      return tx.bill.update({ where: { id: billId }, data: { status: 'void', voidedAt: new Date() } });
    });
  }

  /**
   * Module 02 Phase 5: the real implementation of what the comment above used to defer.
   * Split-tender — one or more Payment rows, summing to at least the bill's grandTotal (a cash
   * overpay's change is computed and returned, never persisted as a Payment) — created in the
   * same transaction as the Bill flipping to `paid`. If the bill has a tableSessionId, that
   * session is closed in the SAME transaction too (via `closeSessionInTx`): a table should
   * never show as still occupied once its bill is actually paid, and the two writes must
   * commit together or not at all.
   */
  async settleBill(
    tenantId: string,
    outletId: string,
    billId: string,
    receivedByUserId: string,
    tenders: SettleTenderInput[],
  ) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    if (!tenders?.length) throw new ApiException(400, 'NO_PAYMENTS', 'At least one payment is required.');
    for (const tender of tenders) {
      if (!Number.isFinite(tender.amount) || tender.amount <= 0) {
        throw new ApiException(400, 'INVALID_AMOUNT', 'Each payment amount must be greater than zero.');
      }
    }

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const bill = await tx.bill.findFirst({ where: { id: billId, outletId } });
      if (!bill) throw new ApiException(404, 'BILL_NOT_FOUND', 'Bill not found.');
      if (bill.status !== 'open') {
        throw new ApiException(409, 'BILL_FINALIZED', 'Only an open bill can be settled.');
      }

      const settlement = evaluateSettlement(Number(bill.grandTotal), tenders);
      if (!settlement.isSettled) {
        throw new ApiException(
          400,
          'INSUFFICIENT_PAYMENT',
          `Payments total ${settlement.totalTendered} but the bill is ${Number(bill.grandTotal)} (short by ${settlement.shortfall}).`,
        );
      }

      await tx.payment.createMany({
        data: tenders.map((tender) => ({
          outletId,
          billId,
          method: tender.method,
          amount: tender.amount,
          reference: tender.reference,
          receivedByUserId,
        })),
      });

      const updated = await tx.bill.update({ where: { id: billId }, data: { status: 'paid', paidAt: new Date() } });

      if (bill.tableSessionId) {
        await this.tableSessions.closeSessionInTx(tx, bill.tableSessionId);
      }

      const payments = await tx.payment.findMany({ where: { billId }, orderBy: { createdAt: 'asc' } });

      return { bill: updated, payments, changeDue: settlement.changeDue };
    });
  }
}
