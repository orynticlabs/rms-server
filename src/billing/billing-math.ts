/**
 * Pure, DB-free calculation — the exact sequence confirmed by the market research in the plan
 * ("Module 02"): subtotal -> discount -> service charge (on the DISCOUNTED subtotal) ->
 * CGST + SGST (computed on subtotal+service charge, as two separate amounts) -> grand total.
 * This is India GST Rule 46 compliance, not a style choice — do not reorder these steps.
 *
 * Deliberately has zero Prisma/NestJS imports so it can be unit-tested with plain numbers.
 */

export interface BillingInput {
  subtotal: number;
  discountType?: 'flat' | 'percent' | null;
  discountValue?: number | null;
  serviceChargeRatePercent: number;
  cgstRatePercent: number;
  sgstRatePercent: number;
}

export interface BillingTotals {
  subtotal: number;
  discountAmount: number;
  serviceChargeAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  grandTotal: number;
}

/** Rounds to 2 decimal places using standard half-up rounding — avoids floating-point drift
 * accumulating across the 4 sequential calculations below. */
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function computeBillTotals(input: BillingInput): BillingTotals {
  const subtotal = round2(input.subtotal);

  let discountAmount = 0;
  if (input.discountType === 'flat' && input.discountValue) {
    discountAmount = Math.min(input.discountValue, subtotal);
  } else if (input.discountType === 'percent' && input.discountValue) {
    discountAmount = (subtotal * input.discountValue) / 100;
  }
  discountAmount = round2(Math.max(0, discountAmount));

  const afterDiscount = round2(subtotal - discountAmount);

  const serviceChargeAmount = round2((afterDiscount * input.serviceChargeRatePercent) / 100);

  const taxableAmount = round2(afterDiscount + serviceChargeAmount);

  const cgstAmount = round2((taxableAmount * input.cgstRatePercent) / 100);
  const sgstAmount = round2((taxableAmount * input.sgstRatePercent) / 100);

  const grandTotal = round2(taxableAmount + cgstAmount + sgstAmount);

  return { subtotal, discountAmount, serviceChargeAmount, cgstAmount, sgstAmount, grandTotal };
}
