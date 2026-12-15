import { Injectable } from '@nestjs/common';
import { generateInsights, isAiConfigured, type Insight } from '../ai/neevcloud.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OverviewService } from './overview.service.js';

type Overview = Awaited<ReturnType<OverviewService['getOverview']>>;

export interface StatusItem { label: string; value: string; tone: 'ok' | 'attention' }
export interface ActivityItem { kind: 'order' | 'kitchen' | 'reservation'; text: string; meta: string }

const AI_TTL_MS = 5 * 60_000;
const SLOW_MINUTES = 12;

/**
 * The admin "AI Insights" side panel: AI call-outs (NeevCloud, cached 5 min per outlet — the only
 * paid part), plus a real "today's status" snapshot and "live activity" feed derived from the
 * same overview numbers. Everything comes from this outlet's real data.
 */
@Injectable()
export class InsightsService {
  private readonly aiCache = new Map<string, { at: number; insights: Insight[] }>();

  constructor(
    private readonly overview: OverviewService,
    private readonly prisma: PrismaService,
  ) {}

  async getInsights(tenantId: string, outletId: string) {
    const o = await this.overview.getOverview(tenantId, outletId);
    const status = this.buildStatus(o);
    const activity = await this.buildActivity(tenantId, outletId, o);

    if (!isAiConfigured()) return { insights: [], configured: false, status, activity };
    const key = `${tenantId}:${outletId}`;
    const hit = this.aiCache.get(key);
    if (hit && Date.now() - hit.at < AI_TTL_MS) return { insights: hit.insights, configured: true, status, activity };
    try {
      const insights = await generateInsights(this.summarize(o));
      this.aiCache.set(key, { at: Date.now(), insights });
      return { insights, configured: true, status, activity };
    } catch (err) {
      console.error('AI insights generation failed:', err);
      return { insights: [], configured: true, error: true, status, activity };
    }
  }

  private summarize(o: Overview): string {
    const pct = (n: number) => `${n >= 0 ? '+' : ''}${n}%`;
    const lines = [
      `Today: ₹${o.today.sales} in sales (${pct(o.today.salesDelta)} vs yesterday same time), ${o.today.orders} orders ` +
        `(${o.today.activeOrders} active now), average order value ₹${o.today.aov} (${pct(o.today.aovDelta)}), ` +
        `${o.today.dineIn} dine-in orders (${pct(o.today.dineInDelta)}), ${o.today.reservations} reservations (${o.today.reservationsPending} pending).`,
    ];
    if (o.topItems.length) lines.push(`Top-selling items today: ${o.topItems.map((i) => `${i.name} (${i.qty})`).join(', ')}.`);
    if (o.lowStock.length) lines.push(`Low stock: ${o.lowStock.map((i) => `${i.name} — ${i.left} left (par ${i.par})`).join('; ')}.`);
    lines.push(`Tables: ${o.tables.occupied}/${o.tables.total} occupied, turnover ${o.tables.turnover} today.`);
    if (o.kitchen.avgPrepMinutes !== null) lines.push(`Average kitchen prep time today: ${o.kitchen.avgPrepMinutes} minutes.`);
    const slow = o.kitchen.tickets.filter((t) => t.minutes >= SLOW_MINUTES);
    if (slow.length) lines.push(`Slow tickets today: ${slow.map((t) => `${t.kot} (${t.items}, ${t.minutes} min)`).join('; ')}.`);
    return lines.join('\n');
  }

  private buildStatus(o: Overview): StatusItem[] {
    return [
      { label: 'Active orders', value: `${o.today.activeOrders} in progress`, tone: 'ok' },
      {
        label: 'Tables',
        value: `${o.tables.occupied}/${o.tables.total} occupied`,
        tone: o.tables.total > 0 && o.tables.occupied === o.tables.total ? 'attention' : 'ok',
      },
      {
        label: 'Kitchen',
        value:
          o.kitchen.avgPrepMinutes !== null
            ? `${o.kitchen.avgPrepMinutes} min avg prep`
            : o.today.activeOrders > 0
              ? `${o.today.activeOrders} active, no completions yet`
              : 'No tickets yet today',
        tone: o.kitchen.avgPrepMinutes !== null && o.kitchen.avgPrepMinutes >= 15 ? 'attention' : 'ok',
      },
      {
        label: 'Low stock',
        value: o.lowStock.length ? `${o.lowStock.length} item${o.lowStock.length === 1 ? '' : 's'}` : 'None',
        tone: o.lowStock.length ? 'attention' : 'ok',
      },
      {
        label: 'Reservations',
        value: o.today.reservationsPending > 0 ? `${o.today.reservationsPending} pending` : `${o.today.reservations} today`,
        tone: o.today.reservationsPending > 0 ? 'attention' : 'ok',
      },
    ];
  }

  private async buildActivity(tenantId: string, outletId: string, o: Overview): Promise<ActivityItem[]> {
    const items: ActivityItem[] = [];
    for (const r of o.recentOrders.slice(0, 3)) {
      items.push({ kind: 'order', text: `Order #${r.id} · ${r.customer} (${r.channel})`, meta: `₹${Number(r.amount).toFixed(0)} · ${r.status}` });
    }
    for (const t of o.kitchen.tickets.filter((t) => t.minutes >= SLOW_MINUTES).slice(0, 2)) {
      items.push({ kind: 'kitchen', text: `KOT ${t.kot} running long — ${t.items || 'items'} (${t.minutes} min)`, meta: `${t.table} · ${t.status}` });
    }
    const upcoming = await this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.reservation.findMany({
        where: { outletId, status: { in: ['new', 'confirmed'] }, reservedFor: { gte: new Date() } },
        orderBy: { reservedFor: 'asc' },
        take: 2,
      }),
    );
    for (const r of upcoming) {
      const time = r.reservedFor.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
      items.push({
        kind: 'reservation',
        text: `Reservation: ${r.customerName}, ${r.partySize} guest${r.partySize === 1 ? '' : 's'}, ${time}`,
        meta: r.status === 'new' ? 'Needs confirmation' : 'Confirmed',
      });
    }
    return items;
  }
}
