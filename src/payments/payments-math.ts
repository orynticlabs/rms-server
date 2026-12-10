/**
 * Pure, DB-free calculation — mirrors billing-math.ts's own convention (zero Prisma/NestJS
 * imports, independently unit-testable). Split-tender: several tenders (cash/card/upi/wallet/
 * other) against one Bill's grandTotal. A cash overpay produces change due, which is computed
 * here and handed back to the caller to show the cashier — it is never itself persisted as a
 * Payment row (it isn't money the business received).
 */

const TOLERANCE = 0.01;

/** Rounds to 2 decimal places — same half-up rounding billing-math.ts uses, for consistency. */
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export interface TenderInput {
  method: 'cash' | 'card' | 'upi' | 'wallet' | 'other';
  amount: number;
}

export interface SettlementResult {
  totalTendered: number;
  /** > 0 only when the tendered cash exceeds what's owed — money to hand back, not money owed. */
  changeDue: number;
  /** > 0 when the tenders don't yet cover the bill. */
  shortfall: number;
  isSettled: boolean;
}

export function evaluateSettlement(grandTotal: number, payments: TenderInput[]): SettlementResult {
  const total = round2(payments.reduce((sum, p) => sum + p.amount, 0));
  const cashTotal = round2(payments.filter((p) => p.method === 'cash').reduce((sum, p) => sum + p.amount, 0));
  const nonCashTotal = round2(total - cashTotal);

  const diff = round2(total - grandTotal);
  const isSettled = diff >= -TOLERANCE;

  // Change is only meaningful against the cash portion: a card/UPI tender can't physically be
  // "overpaid and handed back" the way cash can. What cash actually needed to cover is
  // (bill - non-cash tenders), floored at zero — if non-cash alone already covers the bill,
  // nothing is "needed from cash" and any cash tendered is entirely change.
  const neededFromCash = round2(Math.max(0, grandTotal - nonCashTotal));
  const changeDue = isSettled ? round2(Math.max(0, cashTotal - neededFromCash)) : 0;
  const shortfall = isSettled ? 0 : round2(Math.abs(diff));

  return { totalTendered: total, changeDue, shortfall, isSettled };
}

export interface ShiftVariance {
  expectedCash: number;
  variance: number;
}

/** `variance` is signed: positive = more cash counted than expected (overage), negative = less
 * (shortage). Reported as-is, never clamped — a cashier's drawer being short is exactly the
 * thing this number exists to surface. */
export function computeShiftVariance(
  openingFloat: number,
  cashPaymentsTotal: number,
  cashRefundsTotal: number,
  closingCash: number,
): ShiftVariance {
  const expectedCash = round2(openingFloat + cashPaymentsTotal - cashRefundsTotal);
  const variance = round2(closingCash - expectedCash);
  return { expectedCash, variance };
}
