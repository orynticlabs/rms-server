import { describe, expect, it } from 'vitest';
import { computeBillTotals } from './billing-math.js';

describe('computeBillTotals', () => {
  it('computes a plain bill with no discount/service charge (tax only)', () => {
    // subtotal 1000, 5% GST (2.5% CGST + 2.5% SGST), no discount, no service charge.
    const result = computeBillTotals({
      subtotal: 1000,
      serviceChargeRatePercent: 0,
      cgstRatePercent: 2.5,
      sgstRatePercent: 2.5,
    });
    expect(result.discountAmount).toBe(0);
    expect(result.serviceChargeAmount).toBe(0);
    expect(result.cgstAmount).toBe(25);
    expect(result.sgstAmount).toBe(25);
    expect(result.grandTotal).toBe(1050);
  });

  it('applies a percent discount BEFORE service charge and tax, per GST compliance order', () => {
    // subtotal 1000, 10% discount -> 900. 10% service charge on 900 -> 90. Taxable = 990.
    // 2.5%+2.5% GST on 990 -> 24.75 each. Total = 990 + 24.75 + 24.75 = 1039.5.
    const result = computeBillTotals({
      subtotal: 1000,
      discountType: 'percent',
      discountValue: 10,
      serviceChargeRatePercent: 10,
      cgstRatePercent: 2.5,
      sgstRatePercent: 2.5,
    });
    expect(result.discountAmount).toBe(100);
    expect(result.serviceChargeAmount).toBe(90);
    expect(result.cgstAmount).toBe(24.75);
    expect(result.sgstAmount).toBe(24.75);
    expect(result.grandTotal).toBe(1039.5);
  });

  it('applies a flat discount, clamped so it can never exceed the subtotal', () => {
    const result = computeBillTotals({
      subtotal: 100,
      discountType: 'flat',
      discountValue: 500, // way more than the subtotal
      serviceChargeRatePercent: 0,
      cgstRatePercent: 0,
      sgstRatePercent: 0,
    });
    expect(result.discountAmount).toBe(100); // clamped, not 500
    expect(result.grandTotal).toBe(0);
  });

  it('never produces a negative discount even with a negative input', () => {
    const result = computeBillTotals({
      subtotal: 100,
      discountType: 'flat',
      discountValue: -50,
      serviceChargeRatePercent: 0,
      cgstRatePercent: 0,
      sgstRatePercent: 0,
    });
    expect(result.discountAmount).toBe(0);
    expect(result.grandTotal).toBe(100);
  });

  it('CGST and SGST are two separate, independently-shown amounts, never merged into one', () => {
    const result = computeBillTotals({
      subtotal: 200,
      serviceChargeRatePercent: 0,
      cgstRatePercent: 9,
      sgstRatePercent: 9,
    });
    expect(result.cgstAmount).toBe(18);
    expect(result.sgstAmount).toBe(18);
    expect(result.cgstAmount).not.toBe(result.cgstAmount + result.sgstAmount);
  });
});
