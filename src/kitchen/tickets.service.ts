import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import type { KitchenTicketStatus, Prisma } from '../../generated/prisma-business/index.js';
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
    const sessionIds = [...new Set(tickets.map((t) => t.order.tableSessionId).filter((id): id is string => !!id))];
    if (sessionIds.length === 0) return tickets.map((t) => ({ ...t, tableLabel: null as string | null }));

    const links = await tx.tableSessionTable.findMany({
      where: { sessionId: { in: sessionIds }, isPrimary: true },
      include: { table: true },
    });
    const labelBySession = new Map(links.map((l) => [l.sessionId, l.table.label]));
    return tickets.map((t) => ({ ...t, tableLabel: t.order.tableSessionId ? (labelBySession.get(t.order.tableSessionId) ?? null) : null }));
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
        where: { outletId, ...(status ? { status } : {}), ...(stationId ? { stationId } : {}) },
        orderBy: { createdAt: 'asc' },
        include: TICKET_INCLUDE,
      });
      return this.attachTableLabels(tx, tickets);
    });
  }

  async updateTicketStatus(tenantId: string, outletId: string, ticketId: string, status: KitchenTicketStatus) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const ticket = await tx.kitchenTicket.findFirst({ where: { id: ticketId, outletId } });
      if (!ticket) throw new ApiException(404, 'TICKET_NOT_FOUND', 'Kitchen ticket not found.');
      const updated = await tx.kitchenTicket.update({
        where: { id: ticketId },
        data: { status, ...(status === 'ready' ? { readyAt: new Date() } : {}) },
        include: TICKET_INCLUDE,
      });
      const [withLabel] = await this.attachTableLabels(tx, [updated]);
      return withLabel;
    });
  }
}
