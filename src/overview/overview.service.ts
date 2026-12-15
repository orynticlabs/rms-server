import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/index.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { TablesService } from '../floor-plan/tables.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

// Admin Overview dashboard figures for one outlet — ported from the old frontend's
// orycms/lib/analytics.ts#getOverview onto the unified Order/OrderItem/KitchenTicket/
// Reservation/Ingredient/DiningTable models. Same response shape, so the dashboard UI is unchanged.
// RLS (withOutlet) scopes every query to this tenant+outlet; no tenant filters needed in SQL.
const TZ = 'Asia/Kolkata';
const TODAY = Prisma.raw(`(date_trunc('day', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`);
const ACTIVE = Prisma.raw(`('placed', 'preparing', 'ready')`);

const pctDelta = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : 0);
const shortId = (uuid: string) => uuid.slice(0, 6).toUpperCase();
const CHANNEL: Record<string, string> = { dine_in: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' };
const TABLE_STATUS: Record<string, 'free' | 'occupied' | 'reserved' | 'cleaning'> = {
  available: 'free', occupied: 'occupied', bill_requested: 'occupied', payment_pending: 'occupied',
  reserved: 'reserved', cleaning: 'cleaning', out_of_service: 'cleaning',
};

type Row = Record<string, any>;

@Injectable()
export class OverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
    private readonly tables: TablesService,
  ) {}

  async getOverview(tenantId: string, outletId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const [q, tables] = await Promise.all([
      this.prisma.withOutlet(tenantId, outletId, async (tx) => {
        const run = (sql: Prisma.Sql) => tx.$queryRaw<Row[]>(sql);
        const today = await run(Prisma.sql`SELECT
            COALESCE(sum(subtotal) FILTER (WHERE created_at >= ${TODAY} AND status <> 'cancelled'), 0)::float AS sales,
            count(*) FILTER (WHERE created_at >= ${TODAY} AND status <> 'cancelled')::int AS orders,
            count(*) FILTER (WHERE status IN ${ACTIVE})::int AS active,
            count(*) FILTER (WHERE created_at >= ${TODAY} AND status <> 'cancelled' AND order_type = 'dine_in')::int AS dine_in,
            COALESCE(sum(subtotal) FILTER (WHERE created_at >= ${TODAY} - interval '1 day' AND created_at < now() - interval '1 day' AND status <> 'cancelled'), 0)::float AS sales_y,
            count(*) FILTER (WHERE created_at >= ${TODAY} - interval '1 day' AND created_at < now() - interval '1 day' AND status <> 'cancelled')::int AS orders_y,
            count(*) FILTER (WHERE created_at >= ${TODAY} - interval '1 day' AND created_at < now() - interval '1 day' AND status <> 'cancelled' AND order_type = 'dine_in')::int AS dine_in_y
          FROM orders WHERE created_at >= ${TODAY} - interval '1 day' OR status IN ${ACTIVE}`);
        const hourly = await run(Prisma.sql`SELECT to_char(h AT TIME ZONE ${TZ}, 'HH12 AM') AS d, COALESCE(sum(o.subtotal), 0)::float AS v
            FROM generate_series(${TODAY}, date_trunc('hour', now()), interval '1 hour') h
            LEFT JOIN orders o ON o.status <> 'cancelled' AND o.created_at >= h AND o.created_at < h + interval '1 hour'
           GROUP BY h ORDER BY h`);
        const daily = await run(Prisma.sql`SELECT to_char(d AT TIME ZONE ${TZ}, 'DD Mon') AS d, COALESCE(sum(o.subtotal), 0)::float AS v
            FROM generate_series(${TODAY} - interval '29 days', ${TODAY}, interval '1 day') d
            LEFT JOIN orders o ON o.status <> 'cancelled' AND o.created_at >= d AND o.created_at < d + interval '1 day'
           GROUP BY d ORDER BY d`);
        const channels = await run(Prisma.sql`SELECT order_type::text, count(*)::int AS orders, COALESCE(sum(subtotal), 0)::float AS sales
            FROM orders WHERE created_at >= ${TODAY} AND status <> 'cancelled' GROUP BY order_type`);
        const prep = await run(Prisma.sql`SELECT round(avg(extract(epoch FROM ready_at - created_at) / 60))::int AS m
            FROM kitchen_tickets WHERE ready_at IS NOT NULL AND created_at >= ${TODAY}`);
        const tickets = await run(Prisma.sql`SELECT o.id, o.order_type::text, o.status::text,
              floor(extract(epoch FROM now() - o.created_at) / 60)::int AS minutes,
              (SELECT dt.label FROM table_sessions s JOIN dining_tables dt ON dt.id = s.primary_table_id WHERE s.id = o.table_session_id) AS table_label,
              (SELECT string_agg(oi.quantity || '× ' || oi.product_name, ', ') FROM order_items oi WHERE oi.order_id = o.id AND oi.status <> 'voided') AS items
            FROM orders o WHERE o.status IN ('placed', 'preparing') ORDER BY o.created_at LIMIT 5`);
        const top = await run(Prisma.sql`SELECT oi.product_name AS name, sum(oi.quantity)::int AS qty
            FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE o.status <> 'cancelled' AND oi.status <> 'voided' AND o.created_at >= ${TODAY} - interval '6 days'
           GROUP BY oi.product_name ORDER BY qty DESC LIMIT 6`);
        const low = await run(Prisma.sql`SELECT name, unit, stock_quantity::float AS stock, min_stock_quantity::float AS min
            FROM ingredients WHERE stock_quantity <= min_stock_quantity AND min_stock_quantity > 0
           ORDER BY stock_quantity / NULLIF(min_stock_quantity, 0) LIMIT 5`);
        const recent = await run(Prisma.sql`SELECT o.id, o.created_at, o.customer_name, o.order_type::text, o.status::text, o.subtotal::float AS total,
              (SELECT dt.label FROM table_sessions s JOIN dining_tables dt ON dt.id = s.primary_table_id WHERE s.id = o.table_session_id) AS table_label,
              (SELECT COALESCE(sum(quantity), 0)::int FROM order_items WHERE order_id = o.id AND status <> 'voided') AS items
            FROM orders o ORDER BY o.created_at DESC LIMIT 8`);
        const res = await run(Prisma.sql`SELECT count(*) FILTER (WHERE status NOT IN ('declined', 'cancelled'))::int AS total,
              count(*) FILTER (WHERE status = 'new')::int AS pending
            FROM reservations WHERE reserved_for >= ${TODAY} AND reserved_for < ${TODAY} + interval '1 day'`);
        return { today: today[0], hourly, daily, channels, prep: prep[0], tickets, top, low, recent, res: res[0] };
      }),
      this.tables.listTables(tenantId, outletId),
    ]);

    const t = q.today;
    const completedDineIn = q.channels.find((r) => r.order_type === 'dine_in')?.orders ?? 0;
    const tableLabel = (r: Row) => (r.order_type === 'dine_in' && r.table_label ? `Table ${r.table_label}` : CHANNEL[r.order_type] ?? 'Takeaway');
    return {
      today: {
        sales: t.sales,
        salesDelta: pctDelta(t.sales, t.sales_y),
        orders: t.orders,
        activeOrders: t.active,
        aov: t.orders ? Math.round(t.sales / t.orders) : 0,
        aovDelta: pctDelta(t.orders ? t.sales / t.orders : 0, t.orders_y ? t.sales_y / t.orders_y : 0),
        dineIn: t.dine_in,
        dineInDelta: pctDelta(t.dine_in, t.dine_in_y),
        reservations: q.res.total,
        reservationsPending: q.res.pending,
      },
      sales: {
        Today: q.hourly.map((r) => ({ d: String(r.d).replace(/^0/, ''), v: r.v })),
        '7D': q.daily.slice(-7),
        '30D': q.daily,
      },
      channels: q.channels.map((r) => ({ name: CHANNEL[r.order_type] ?? r.order_type, orders: r.orders, sales: r.sales })),
      kitchen: {
        avgPrepMinutes: q.prep?.m ?? null,
        tickets: q.tickets.map((r) => ({ kot: shortId(r.id), table: tableLabel(r), items: r.items ?? '', minutes: r.minutes, status: r.status })),
      },
      topItems: q.top,
      lowStock: q.low.map((r) => ({ name: r.name, left: `${r.stock} ${r.unit}`, par: `${r.min} ${r.unit}` })),
      recentOrders: q.recent.map((r) => ({
        id: shortId(r.id),
        time: new Date(r.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: TZ }),
        customer: r.order_type === 'dine_in' && r.table_label ? `${r.customer_name ?? 'Guest'} · Table ${r.table_label}` : (r.customer_name ?? 'Guest'),
        items: r.items,
        channel: CHANNEL[r.order_type] ?? 'Takeaway',
        status: r.status,
        amount: r.total,
      })),
      tables: {
        total: tables.length,
        occupied: tables.filter((x) => TABLE_STATUS[x.displayStatus] === 'occupied').length,
        turnover: tables.length ? Math.round((completedDineIn / tables.length) * 10) / 10 : 0,
        layout: tables.map((x) => ({ id: x.label, status: TABLE_STATUS[x.displayStatus] ?? 'free' })),
      },
    };
  }
}
