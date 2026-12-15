import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import type { OrderStatus, OrderType } from '../../generated/prisma/index.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { TableSessionsService } from '../floor-plan/table-sessions.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { TicketsService } from '../kitchen/tickets.service.js';

export interface CreateOrderItemInput {
  productId: string;
  variantId?: string;
  modifierIds?: string[];
  quantity: number;
  notes?: string;
}

export interface CreateOrderInput {
  orderType?: OrderType;
  tableId?: string;
  tableSessionId?: string;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  items: CreateOrderItemInput[];
}

const ORDER_INCLUDE = { items: { include: { modifiers: true } } };

/**
 * Each ordering round is its own Order — never items appended to a previous one, per the
 * market research (every surveyed POS fires a new KOT per round). Dine-in orders auto-open-or-
 * join a TableSession via Module 01's `TableSessionsService.openSession`, reused directly.
 * Every price is looked up fresh from the tenant-wide catalog and snapshotted onto the order —
 * never trusts a client-sent price, ported from the old frontend's `orders.ts#placeOrder`.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
    private readonly permissions: PermissionsService,
    private readonly tableSessions: TableSessionsService,
    private readonly tickets: TicketsService,
    private readonly inventory: InventoryService,
  ) {}

  async listOrders(tenantId: string, outletId: string, status?: OrderStatus, tableSessionId?: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const orders = await tx.order.findMany({
        where: { outletId, ...(status ? { status } : {}), ...(tableSessionId ? { tableSessionId } : {}) },
        orderBy: { createdAt: 'desc' },
        include: ORDER_INCLUDE,
      });
      const labels = await this.tickets.tableLabelsForSessions(tx, orders.map((o) => o.tableSessionId));
      return orders.map((o) => ({ ...o, tableLabel: o.tableSessionId ? (labels.get(o.tableSessionId) ?? null) : null }));
    });
  }

  /** Was computed client-side in rms-web's /admin/guests (grouping raw listOrders() output and
   * deciding segments in the browser) — moved here per the frontend/backend architecture audit:
   * segmentation thresholds (regulars = 3+ orders, new = first order within 14 days, lapsed = no
   * order in 30+ days) are real business rules, not presentation. The frontend now only renders
   * this pre-computed list. There's no dedicated Customer model (same as the old schema's own
   * analytics.ts) — a customer is still just whichever phone/name appears on past orders. */
  async listCustomers(tenantId: string, outletId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const orders = await this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.order.findMany({
        where: { outletId, status: { not: 'cancelled' }, customerPhone: { not: null } },
        orderBy: { createdAt: 'asc' },
        select: { customerPhone: true, customerName: true, subtotal: true, createdAt: true },
      }),
    );

    const byPhone = new Map<
      string,
      { phone: string; name: string; orders: number; totalSpent: number; firstOrder: Date; lastOrder: Date }
    >();
    for (const o of orders) {
      const phone = o.customerPhone!;
      const existing = byPhone.get(phone);
      if (existing) {
        existing.orders += 1;
        existing.totalSpent += Number(o.subtotal);
        existing.lastOrder = o.createdAt;
        if (o.customerName) existing.name = o.customerName;
      } else {
        byPhone.set(phone, { phone, name: o.customerName ?? '', orders: 1, totalSpent: Number(o.subtotal), firstOrder: o.createdAt, lastOrder: o.createdAt });
      }
    }

    const now = Date.now();
    const DAY = 86_400_000;
    return [...byPhone.values()]
      .map((c) => {
        let segment: 'regulars' | 'new' | 'lapsed' | null = null;
        if (now - c.lastOrder.getTime() > 30 * DAY) segment = 'lapsed';
        else if (c.orders >= 3) segment = 'regulars';
        else if (now - c.firstOrder.getTime() <= 14 * DAY) segment = 'new';
        return { ...c, segment };
      })
      .sort((a, b) => b.lastOrder.getTime() - a.lastOrder.getTime());
  }

  async getOrder(tenantId: string, outletId: string, orderId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const order = await this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.order.findFirst({ where: { id: orderId, outletId }, include: ORDER_INCLUDE }),
    );
    if (!order) throw new ApiException(404, 'ORDER_NOT_FOUND', 'Order not found.');
    return order;
  }

  /** `placedByUserId` is null for a Frontstore-originated order (no staff user placed it — see
   *  src/frontstore). `Order.placedByUserId`/`OrderStatusHistory.changedByUserId` are already
   *  nullable in the schema for exactly this case. */
  async createOrder(tenantId: string, outletId: string, placedByUserId: string | null, input: CreateOrderInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    if (!input.items?.length) throw new ApiException(400, 'NO_ITEMS', 'At least one item is required.');

    const orderType = input.orderType ?? 'dine_in';
    let tableSessionId: string | null = null;

    if (orderType === 'dine_in') {
      if (input.tableSessionId) {
        tableSessionId = input.tableSessionId;
      } else if (input.tableId) {
        const session = await this.tableSessions.openSession(tenantId, outletId, input.tableId, { source: 'staff' });
        tableSessionId = session.id;
      } else {
        throw new ApiException(400, 'TABLE_REQUIRED', 'Dine-in orders need a tableId or tableSessionId.');
      }
    }

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      // Every price is looked up HERE, fresh, scoped to this tenant — never from the request
      // body. Catalog tables are tenant-scoped (no outlet_id), but withOutlet already set
      // app.tenant_id too, so these reads are correctly RLS-scoped in the same transaction.
      let subtotal = 0;
      const resolvedItems: {
        productId: string;
        productName: string;
        variantLabel: string | null;
        unitPrice: number;
        quantity: number;
        lineTotal: number;
        notes?: string;
        modifiers: { modifierName: string; priceDelta: number }[];
      }[] = [];

      for (const item of input.items) {
        const product = await tx.product.findFirst({ where: { id: item.productId } });
        if (!product || !product.isAvailable) {
          throw new ApiException(400, 'PRODUCT_UNAVAILABLE', `Product ${item.productId} is not available.`);
        }
        let unitPrice = Number(product.basePrice);
        let variantLabel: string | null = null;
        if (item.variantId) {
          const variant = await tx.productVariant.findFirst({ where: { id: item.variantId, productId: product.id } });
          if (!variant) throw new ApiException(400, 'VARIANT_NOT_FOUND', `Variant ${item.variantId} not found for this product.`);
          unitPrice = Number(variant.price);
          variantLabel = variant.label;
        }

        const modifiers: { modifierName: string; priceDelta: number }[] = [];
        for (const modifierId of item.modifierIds ?? []) {
          const modifier = await tx.modifier.findFirst({ where: { id: modifierId } });
          if (!modifier) throw new ApiException(400, 'MODIFIER_NOT_FOUND', `Modifier ${modifierId} not found.`);
          modifiers.push({ modifierName: modifier.name, priceDelta: Number(modifier.priceDelta) });
        }

        const quantity = Math.max(1, Math.min(50, Math.round(item.quantity)));
        const perUnit = unitPrice + modifiers.reduce((sum, m) => sum + m.priceDelta, 0);
        const lineTotal = perUnit * quantity;
        subtotal += lineTotal;

        resolvedItems.push({
          productId: product.id,
          productName: product.name,
          variantLabel,
          unitPrice,
          quantity,
          lineTotal,
          notes: item.notes,
          modifiers,
        });
      }

      const order = await tx.order.create({
        data: {
          outletId,
          tableSessionId,
          orderType,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          notes: input.notes,
          placedByUserId,
          subtotal,
        },
      });

      const createdItems: { id: string; productId: string | null }[] = [];
      for (const item of resolvedItems) {
        const orderItem = await tx.orderItem.create({
          data: {
            outletId,
            orderId: order.id,
            productId: item.productId,
            productName: item.productName,
            variantLabel: item.variantLabel,
            unitPrice: item.unitPrice,
            quantity: item.quantity,
            lineTotal: item.lineTotal,
            notes: item.notes,
          },
        });
        createdItems.push({ id: orderItem.id, productId: item.productId });
        if (item.modifiers.length) {
          await tx.orderItemModifier.createMany({
            data: item.modifiers.map((m) => ({ orderItemId: orderItem.id, modifierName: m.modifierName, priceDelta: m.priceDelta })),
          });
        }
      }

      await tx.orderStatusHistory.create({ data: { orderId: order.id, status: 'placed', changedByUserId: placedByUserId } });

      // Same transaction as the order/items above — KOT exists the instant the order does, or
      // neither does. See Module 02 Phase 3 / TicketsService#generateTicketsForOrder.
      await this.tickets.generateTicketsForOrder(tx, tenantId, outletId, order.id, createdItems);

      // Real-time stock: take recipe-linked ingredients out of stock the instant this order is
      // placed, same transaction, so a failed deduction rolls the whole order back too — ported
      // from the old frontend's deductStockWith.
      await this.inventory.deductForOrder(
        tx,
        outletId,
        order.id,
        resolvedItems.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      );

      return tx.order.findUniqueOrThrow({ where: { id: order.id }, include: ORDER_INCLUDE });
    });
  }

  /** `cancelled` additionally needs `reason`; `billed` is set by Phase 4 (Billing), not through
   * this endpoint — reserved in the enum, not reachable manually yet. */
  async updateStatus(tenantId: string, outletId: string, orderId: string, changedByUserId: string, status: OrderStatus, note?: string) {
    if (status === 'billed') throw new ApiException(400, 'INVALID_STATUS', '"billed" is set by the billing step, not directly.');
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const order = await tx.order.findFirst({ where: { id: orderId, outletId } });
      if (!order) throw new ApiException(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (order.status === 'billed' || order.status === 'cancelled') {
        throw new ApiException(409, 'ORDER_FINALIZED', 'This order is already billed or cancelled.');
      }
      const updated = await tx.order.update({
        where: { id: orderId },
        data: { status, ...(status === 'cancelled' ? { cancelReason: note } : {}), updatedAt: new Date() },
      });
      await tx.orderStatusHistory.create({ data: { orderId, status, changedByUserId, note } });
      // Cancelling an order means the kitchen never actually used what was deducted for it —
      // give it back, same transaction, so stock stays real-time either direction.
      if (status === 'cancelled') await this.inventory.restockForOrder(tx, outletId, orderId);
      else await this.tickets.syncTicketsFromOrder(tx, orderId, status);
      return updated;
    });
  }

  /** Voiding a fired item requires `orders:void` — the research finding that every surveyed POS
   * gates this behind manager approval, enforced via the same PermissionsService Module 01
   * introduced (holding the permission is the approval; no separate request/approve workflow
   * built — see the plan for why that's deliberately out of scope here). */
  async voidItem(tenantId: string, outletId: string, itemId: string, voidedByUserId: string, reason: string) {
    if (!reason?.trim()) throw new ApiException(400, 'REASON_REQUIRED', 'A void reason is required.');
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(voidedByUserId, tenantId, outletId, 'orders:void');

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const item = await tx.orderItem.findFirst({ where: { id: itemId, outletId } });
      if (!item) throw new ApiException(404, 'ITEM_NOT_FOUND', 'Order item not found.');
      if (item.status === 'voided') throw new ApiException(409, 'ALREADY_VOIDED', 'This item is already voided.');

      const updated = await tx.orderItem.update({
        where: { id: itemId },
        data: { status: 'voided', voidReason: reason.trim(), voidedByUserId, voidedAt: new Date() },
      });
      // Keep the order's subtotal consistent — a voided item no longer counts toward it.
      await tx.order.update({
        where: { id: item.orderId },
        data: { subtotal: { decrement: item.lineTotal }, updatedAt: new Date() },
      });
      return updated;
    });
  }
}
