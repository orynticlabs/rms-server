import type { KitchenTicketStatus, OrderStatus } from '../../generated/prisma/index.js';

/**
 * Kitchen ⇄ order status rules — one place, so the Kitchen Display, Orders, the waiter screen and
 * notifications can never disagree about where an order is.
 *
 * Kitchen → order: any ticket being prepared moves a placed order to "preparing"; every ticket
 * ready moves it to "ready". Orders that staff already moved past the kitchen (served/billed) or
 * cancelled are never pulled backwards.
 */
export function orderStatusFromTickets(current: OrderStatus, tickets: KitchenTicketStatus[]): OrderStatus {
  if (current !== 'placed' && current !== 'preparing') return current;
  if (tickets.length === 0) return current;
  if (tickets.every((t) => t === 'ready')) return 'ready';
  if (tickets.some((t) => t !== 'new')) return 'preparing';
  return current;
}

/** Order → kitchen: when staff advance the order itself, tickets that are behind catch up. */
export function ticketStatusFromOrder(order: OrderStatus, ticket: KitchenTicketStatus): KitchenTicketStatus {
  if (order === 'preparing' && ticket === 'new') return 'preparing';
  if ((order === 'ready' || order === 'served' || order === 'billed') && ticket !== 'ready') return 'ready';
  return ticket;
}
