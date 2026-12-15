import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { TableSessionsService } from '../floor-plan/table-sessions.service.js';
import { OrdersService, type CreateOrderInput } from '../orders/orders.service.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReservationsService } from '../reservations/reservations.service.js';

interface Scope { tenantId: string; outletId: string }

/**
 * Public (signed-out) customer surface: the themed website, the public menu, table-QR ordering,
 * customer orders and booking requests. Every write goes through the SAME services the admin uses
 * (OrdersService / ReservationsService), so a customer's order shows up in Orders, KDS, Billing
 * and the Overview immediately — one pipeline, one source of truth. Prices are always resolved
 * server-side by OrdersService, never taken from the request.
 */
@Injectable()
export class StorefrontService {
  constructor(
    private readonly db: AuthPrismaService,
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly reservations: ReservationsService,
    private readonly tableSessions: TableSessionsService,
  ) {}

  private async resolve(sql: 'site' | 'outlet', key: string): Promise<Scope> {
    const rows =
      sql === 'site'
        ? await this.db.$queryRaw<{ tenant_id: string; outlet_id: string }[]>`SELECT * FROM public_resolve_site(${key})`
        : /^[0-9a-f-]{36}$/i.test(key)
          ? await this.db.$queryRaw<{ tenant_id: string; outlet_id: string }[]>`SELECT * FROM public_resolve_outlet(${key}::uuid)`
          : [];
    if (!rows[0]) throw new ApiException(404, 'NOT_FOUND', sql === 'site' ? 'No website at this address.' : 'This restaurant was not found.');
    return { tenantId: rows[0].tenant_id, outletId: rows[0].outlet_id };
  }

  private async payload({ tenantId, outletId }: Scope) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const outlet = await tx.outlet.findUniqueOrThrow({ where: { id: outletId } });
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { businessName: true } });
      const categories = await tx.category.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, name: true, description: true, imageUrl: true, sortOrder: true },
      });
      const products = await tx.product.findMany({
        where: { isAvailable: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: {
          id: true, categoryId: true, name: true, description: true, images: true, basePrice: true,
          discountPrice: true, isVeg: true, foodType: true, spiceLevel: true, tags: true, dietaryTags: true,
          allergens: true, calories: true, prepTimeMinutes: true, channels: true,
          variants: { orderBy: { sortOrder: 'asc' }, select: { id: true, label: true, price: true } },
          modifierGroups: {
            orderBy: { sortOrder: 'asc' },
            select: { group: { select: { id: true, name: true, isMultiSelect: true, minSelect: true, maxSelect: true,
              modifiers: { orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, priceDelta: true } } } } },
          },
        },
      });
      return {
        outlet: {
          id: outlet.id, tenantId, businessName: tenant.businessName, name: outlet.name, legalBusinessName: outlet.legalBusinessName,
          address: outlet.address, city: outlet.city, state: outlet.state, pincode: outlet.pincode,
          phone: outlet.phone, businessEmail: outlet.businessEmail, website: outlet.website,
          businessHours: outlet.businessHours, logoUrl: outlet.businessLogoUrl, currency: outlet.currency,
          themeId: outlet.themeId, storefrontSlug: outlet.storefrontSlug,
        },
        categories,
        products: products.map(({ modifierGroups, ...p }) => ({ ...p, modifierGroups: modifierGroups.map((m) => m.group) })),
      };
    });
  }

  async getSite(slug: string) {
    return this.payload(await this.resolve('site', slug));
  }

  async getMenu(outletId: string) {
    return this.payload(await this.resolve('outlet', outletId));
  }

  /** Resolves a printed table QR to its restaurant + table, and counts the scan. */
  async resolveQr(token: string) {
    const rows = await this.db.$queryRaw<{ tenant_id: string; outlet_id: string; table_id: string }[]>`SELECT * FROM public_resolve_qr(${token})`;
    const row = rows[0];
    if (!row) throw new ApiException(404, 'QR_NOT_FOUND', 'This table code is not active.');
    const table = await this.prisma.withOutlet(row.tenant_id, row.outlet_id, async (tx) => {
      await tx.tableQrCode.updateMany({ where: { token }, data: { scanCount: { increment: 1 }, lastScannedAt: new Date() } });
      return tx.diningTable.findUniqueOrThrow({ where: { id: row.table_id }, select: { id: true, label: true, name: true } });
    });
    return { outletId: row.outlet_id, table };
  }

  /** The table's running tab — everything ordered on its open session, for the guests' "View bill". */
  async getTab(token: string) {
    const scope = await this.qrScope(token);
    return this.prisma.withOutlet(scope.tenantId, scope.outletId, async (tx) => {
      const link = await tx.tableSessionTable.findFirst({ where: { tableId: scope.tableId, session: { closedAt: null } }, include: { session: true } });
      if (!link) return { tab: null };
      const orders = await tx.order.findMany({
        where: { tableSessionId: link.sessionId, status: { not: 'cancelled' } },
        include: { items: { where: { status: { not: 'voided' } } } },
      });
      const lines = new Map<string, { name: string; quantity: number; amount: number }>();
      let total = 0;
      for (const o of orders) {
        for (const i of o.items) {
          const amount = Number(i.lineTotal);
          total += amount;
          const prev = lines.get(i.productName) ?? { name: i.productName, quantity: 0, amount: 0 };
          lines.set(i.productName, { name: i.productName, quantity: prev.quantity + i.quantity, amount: prev.amount + amount });
        }
      }
      return {
        tab: {
          orderCount: orders.length,
          total,
          items: [...lines.values()],
          billRequested: link.session.billState === 'bill_requested',
          waiterCalled: /Guest called a waiter/.test(link.session.notes ?? ''),
        },
      };
    });
  }

  /** "Request bill" flips the session's bill state (shown on Floor Plan); "Call waiter" notes it on the session. */
  async tableRequest(token: string, kind: unknown) {
    if (kind !== 'bill' && kind !== 'waiter') throw new ApiException(400, 'INVALID_INPUT', 'Unknown request.');
    const scope = await this.qrScope(token);
    return this.prisma.withOutlet(scope.tenantId, scope.outletId, async (tx) => {
      const link = await tx.tableSessionTable.findFirst({ where: { tableId: scope.tableId, session: { closedAt: null } }, include: { session: true } });
      if (!link) throw new ApiException(409, 'NO_OPEN_TAB', 'Place an order first — then you can call the staff from here.');
      const time = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
      await tx.tableSession.update({
        where: { id: link.sessionId },
        data:
          kind === 'bill'
            ? { billState: 'bill_requested' }
            : { notes: [link.session.notes, `Guest called a waiter at ${time}`].filter(Boolean).join('\n').slice(-1000) },
      });
      return { ok: true };
    });
  }

  private async qrScope(token: string) {
    const rows = await this.db.$queryRaw<{ tenant_id: string; outlet_id: string; table_id: string }[]>`SELECT * FROM public_resolve_qr(${token})`;
    if (!rows[0]) throw new ApiException(404, 'QR_NOT_FOUND', 'This table code is not active.');
    return { tenantId: rows[0].tenant_id, outletId: rows[0].outlet_id, tableId: rows[0].table_id };
  }

  async placeOrder(outletId: string, body: Record<string, unknown>) {
    const scope = await this.resolve('outlet', outletId);
    const items = Array.isArray(body?.items) ? (body.items as CreateOrderInput['items']) : [];
    if (!items.length) throw new ApiException(400, 'NO_ITEMS', 'Add at least one item.');
    const customerName = typeof body?.customerName === 'string' ? body.customerName.trim().slice(0, 80) : '';
    const customerPhone = typeof body?.customerPhone === 'string' ? body.customerPhone.trim().slice(0, 20) : '';
    if (!customerName || !customerPhone) throw new ApiException(400, 'INVALID_INPUT', 'Name and phone are required.');

    let orderType: CreateOrderInput['orderType'] = body?.orderType === 'delivery' ? 'delivery' : 'takeaway';
    let tableSessionId: string | undefined;
    if (typeof body?.qrToken === 'string' && body.qrToken) {
      // Dine-in is only ever via a real, active table QR from this same outlet — never a raw tableId.
      const qr = await this.resolveQr(body.qrToken);
      if (qr.outletId !== scope.outletId) throw new ApiException(400, 'QR_MISMATCH', 'This table code belongs to a different restaurant.');
      const session = await this.tableSessions.openSession(scope.tenantId, scope.outletId, qr.table.id, { source: 'qr' });
      orderType = 'dine_in';
      tableSessionId = session.id;
    }

    const order = await this.orders.createOrder(scope.tenantId, scope.outletId, null, {
      orderType,
      tableSessionId,
      customerName,
      customerPhone,
      notes: typeof body?.notes === 'string' ? body.notes.trim().slice(0, 500) : undefined,
      items: items.map((i) => ({
        productId: String(i.productId),
        variantId: i.variantId ? String(i.variantId) : undefined,
        modifierIds: Array.isArray(i.modifierIds) ? i.modifierIds.map(String) : undefined,
        quantity: Number(i.quantity) || 1,
        notes: typeof i.notes === 'string' ? i.notes.slice(0, 200) : undefined,
      })),
    });
    return { id: order.id, status: order.status, subtotal: order.subtotal, orderType: order.orderType };
  }

  async requestReservation(outletId: string, body: Record<string, unknown>) {
    const scope = await this.resolve('outlet', outletId);
    const r = await this.reservations.createReservation(scope.tenantId, scope.outletId, {
      customerName: typeof body?.customerName === 'string' ? body.customerName.slice(0, 80) : '',
      customerPhone: typeof body?.customerPhone === 'string' ? body.customerPhone.slice(0, 20) : '',
      partySize: Number(body?.partySize),
      // The website booking form sends a local date + time (the restaurant's own clock, IST).
      reservedFor:
        typeof body?.reservedFor === 'string'
          ? body.reservedFor
          : typeof body?.date === 'string' && typeof body?.time === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) && /^\d{2}:\d{2}$/.test(body.time)
            ? `${body.date}T${body.time}:00+05:30`
            : '',
      notes: typeof body?.notes === 'string' ? body.notes.slice(0, 500) : undefined,
      source: 'website',
    });
    return { id: r.id, status: r.status, reservedFor: r.reservedFor };
  }
}
