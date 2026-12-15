import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import type { KitchenTicketStatus, OrderStatus, Prisma } from '../../generated/prisma/index.js';
import { orderStatusFromTickets, ticketStatusFromOrder } from './ticket-sync.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const TICKET_INCLUDE = {
  station: true,
  order: true,
  items: { include: { orderItem: { include: { modifiers: true } } } },
};

/**
 * `generateTicketsForOrder` runs INSIDE the caller's own transaction (OrdersService#createOrder)
 * — takes `tx` directly rather than opening its own, so ticket creation is atomic with the order
 * itself: either the order, its items, AND its tickets all commit together, or none do. This is
 * the one method in this service not wrapped in its own `withOutlet`.
 */
@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
  ) {}

  /**
   * `Order.tableSessionId` is a plain column with no declared Prisma relation to `TableSession`
   * (and `TableSession` has no back-relation to `Order` either) — so a ticket's table label can't
   * be pulled in via `include`. One batched lookup per listTickets/updateTicketStatus call instead
   * of including it per-ticket — still a single extra query, not N+1.
   */
  private async attachTableLabels<T extends { order: { tableSessionId: string | null } }>(tx: Prisma.TransactionClient, tickets: T[]) {
    const labels = await this.tableLabelsForSessions(tx, tickets.map((t) => t.order.tableSessionId));
    return tickets.map((t) => ({ ...t, tableLabel: t.order.tableSessionId ? (labels.get(t.order.tableSessionId) ?? null) : null }));
  }

  /** Table session → its primary table's label. Shared by the kitchen display and the order list,
   * since Order.tableSessionId has no Prisma relation to TableSession. */
  async tableLabelsForSessions(tx: Prisma.TransactionClient, sessionIds: (string | null)[]): Promise<Map<string, string>> {
    const ids = [...new Set(sessionIds.filter((id): id is string => !!id))];
    if (ids.length === 0) return new Map();
    const links = await tx.tableSessionTable.findMany({ where: { sessionId: { in: ids }, isPrimary: true }, include: { table: true } });
    return new Map(links.map((l) => [l.sessionId, l.table.label]));
  }

  async generateTicketsForOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    orderId: string,
    items: { id: string; productId: string | null }[],
  ): Promise<void> {
    // Group items by assigned station — items with no ProductStation row (or no productId at
    // all) land together on one "General" ticket (stationId: null), never dropped.
    const groups = new Map<string | null, string[]>(); // stationId|null -> orderItemIds
    for (const item of items) {
      let stationId: string | null = null;
      if (item.productId) {
        const assignment = await tx.productStation.findUnique({
          where: { outletId_productId: { outletId, productId: item.productId } },
        });
        stationId = assignment?.stationId ?? null;
      }
      const group = groups.get(stationId) ?? [];
      group.push(item.id);
      groups.set(stationId, group);
    }

    for (const [stationId, itemIds] of groups) {
      const ticket = await tx.kitchenTicket.create({ data: { outletId, orderId, stationId } });
      await tx.kitchenTicketItem.createMany({ data: itemIds.map((orderItemId) => ({ ticketId: ticket.id, orderItemId })) });
    }
  }

  async listTickets(tenantId: string, outletId: string, status?: KitchenTicketStatus, stationId?: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const tickets = await tx.kitchenTicket.findMany({
        // Cancelled orders never reach the pass, and served/billed ones have left it — the
        // kitchen display shows only work that is still in the kitchen.
        where: {
          outletId,
          order: { status: { notIn: ['cancelled', 'served', 'billed'] } },
          ...(status ? { status } : {}),
          ...(stationId ? { stationId } : {}),
        },
        orderBy: { createdAt: 'asc' },
        include: TICKET_INCLUDE,
      });
      return this.attachTableLabels(tx, tickets);
    });
  }

  async updateTicketStatus(tenantId: string, outletId: string, ticketId: string, status: KitchenTicketStatus, changedByUserId?: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const ticket = await tx.kitchenTicket.findFirst({ where: { id: ticketId, outletId } });
      if (!ticket) throw new ApiException(404, 'TICKET_NOT_FOUND', 'Kitchen ticket not found.');
      const updated = await tx.kitchenTicket.update({
        where: { id: ticketId },
        data: { status, ...(status === 'ready' ? { readyAt: new Date() } : {}) },
        include: TICKET_INCLUDE,
      });
      await this.syncOrderFromTickets(tx, ticket.orderId, changedByUserId ?? null);
      const [withLabel] = await this.attachTableLabels(tx, [updated]);
      return withLabel;
    });
  }

  /** Kitchen → order (same transaction): see ticket-sync.ts for the rules. */
  async syncOrderFromTickets(tx: Prisma.TransactionClient, orderId: string, changedByUserId: string | null) {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { status: true } });
    if (!order) return;
    const tickets = await tx.kitchenTicket.findMany({ where: { orderId }, select: { status: true } });
    const next = orderStatusFromTickets(order.status, tickets.map((t) => t.status));
    if (next === order.status) return;
    await tx.order.update({ where: { id: orderId }, data: { status: next, updatedAt: new Date() } });
    await tx.orderStatusHistory.create({ data: { orderId, status: next, changedByUserId, note: 'Kitchen display' } });
  }

  /** Order → kitchen (same transaction): tickets behind the order's new status catch up. */
  async syncTicketsFromOrder(tx: Prisma.TransactionClient, orderId: string, orderStatus: OrderStatus) {
    const tickets = await tx.kitchenTicket.findMany({ where: { orderId }, select: { id: true, status: true } });
    for (const t of tickets) {
      const next = ticketStatusFromOrder(orderStatus, t.status);
      if (next !== t.status) {
        await tx.kitchenTicket.update({ where: { id: t.id }, data: { status: next, ...(next === 'ready' ? { readyAt: new Date() } : {}) } });
      }
    }
  }
}
