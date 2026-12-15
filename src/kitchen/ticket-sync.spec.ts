import { describe, expect, it } from 'vitest';
import { orderStatusFromTickets, ticketStatusFromOrder } from './ticket-sync.js';

describe('orderStatusFromTickets', () => {
  it('moves a placed order to preparing once any ticket starts', () => {
    expect(orderStatusFromTickets('placed', ['preparing', 'new'])).toBe('preparing');
  });
  it('moves the order to ready only when every ticket is ready', () => {
    expect(orderStatusFromTickets('preparing', ['ready', 'preparing'])).toBe('preparing');
    expect(orderStatusFromTickets('preparing', ['ready', 'ready'])).toBe('ready');
    expect(orderStatusFromTickets('placed', ['ready'])).toBe('ready');
  });
  it('never pulls served, billed or cancelled orders backwards', () => {
    for (const s of ['served', 'billed', 'cancelled', 'ready'] as const) expect(orderStatusFromTickets(s, ['new'])).toBe(s);
  });
  it('leaves the order alone with no tickets or all-new tickets', () => {
    expect(orderStatusFromTickets('placed', [])).toBe('placed');
    expect(orderStatusFromTickets('placed', ['new', 'new'])).toBe('placed');
  });
});

describe('ticketStatusFromOrder', () => {
  it('catches tickets up to the order', () => {
    expect(ticketStatusFromOrder('preparing', 'new')).toBe('preparing');
    expect(ticketStatusFromOrder('ready', 'new')).toBe('ready');
    expect(ticketStatusFromOrder('served', 'preparing')).toBe('ready');
  });
  it('never moves a ticket backwards', () => {
    expect(ticketStatusFromOrder('preparing', 'ready')).toBe('ready');
    expect(ticketStatusFromOrder('placed', 'preparing')).toBe('preparing');
  });
});
