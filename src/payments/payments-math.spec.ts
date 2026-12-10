import { describe, expect, it } from 'vitest';
import { computeShiftVariance, evaluateSettlement } from './payments-math.js';

describe('evaluateSettlement', () => {
  it('settles exactly with a single cash tender, zero change', () => {
    const result = evaluateSettlement(500, [{ method: 'cash', amount: 500 }]);
    expect(result.isSettled).toBe(true);
    expect(result.changeDue).toBe(0);
    expect(result.shortfall).toBe(0);
  });

  it('splits across cash + card and settles exactly', () => {
    const result = evaluateSettlement(1039.5, [
      { method: 'card', amount: 1000 },
      { method: 'cash', amount: 39.5 },
    ]);
    expect(result.totalTendered).toBe(1039.5);
    expect(result.isSettled).toBe(true);
    expect(result.changeDue).toBe(0);
  });

  it('computes change due on a cash overpay', () => {
    // Bill is 450, customer hands over a 500 note.
    const result = evaluateSettlement(450, [{ method: 'cash', amount: 500 }]);
    expect(result.isSettled).toBe(true);
    expect(result.changeDue).toBe(50);
  });

  it('never gives change against a card/UPI overpay — only cash can be handed back', () => {
    // Card terminal was charged 500 for a 450 bill (e.g. terminal rounding) — not this system's
    // problem to "refund" as change; it's flagged as settled with zero change due.
    const result = evaluateSettlement(450, [{ method: 'card', amount: 500 }]);
    expect(result.isSettled).toBe(true);
    expect(result.changeDue).toBe(0);
  });

  it('change is computed only on the cash in excess of what non-cash tenders did not cover', () => {
    // Bill 1000: 700 by card + 400 cash. Card covers 700, remaining owed 300, cash 400 -> change 100.
    const result = evaluateSettlement(1000, [
      { method: 'card', amount: 700 },
      { method: 'cash', amount: 400 },
    ]);
    expect(result.isSettled).toBe(true);
    expect(result.changeDue).toBe(100);
  });

  it('flags an underpaid bill as not settled, with the correct shortfall', () => {
    const result = evaluateSettlement(1000, [{ method: 'cash', amount: 400 }]);
    expect(result.isSettled).toBe(false);
    expect(result.shortfall).toBe(600);
    expect(result.changeDue).toBe(0);
  });

  it('tolerates a sub-paisa rounding difference as settled', () => {
    const result = evaluateSettlement(100, [{ method: 'cash', amount: 99.995 }]);
    expect(result.isSettled).toBe(true);
  });
});

describe('computeShiftVariance', () => {
  it('reports zero variance when counted cash matches opening float + cash takings', () => {
    const result = computeShiftVariance(2000, 5500, 0, 7500);
    expect(result.expectedCash).toBe(7500);
    expect(result.variance).toBe(0);
  });

  it('reports a positive variance (overage) when more cash is counted than expected', () => {
    const result = computeShiftVariance(2000, 5500, 0, 7600);
    expect(result.expectedCash).toBe(7500);
    expect(result.variance).toBe(100);
  });

  it('reports a negative variance (shortage) when less cash is counted than expected', () => {
    const result = computeShiftVariance(2000, 5500, 0, 7400);
    expect(result.expectedCash).toBe(7500);
    expect(result.variance).toBe(-100);
  });

  it('subtracts cash refunds from the expected cash', () => {
    const result = computeShiftVariance(2000, 5500, 300, 7200);
    expect(result.expectedCash).toBe(7200);
    expect(result.variance).toBe(0);
  });
});
