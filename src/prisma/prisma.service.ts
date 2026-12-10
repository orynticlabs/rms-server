import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '../../generated/prisma-business/index.js';
import { AuthPrismaService } from './auth-prisma.service.js';

/**
 * Runtime access to the BUSINESS data (Catalog/Orders/Billing/KDS/Payments/Floor Plan etc.) —
 * DATABASE-PER-TENANT, not a single shared database. Each tenant's business data lives in its
 * own physical Postgres database (`rms_tenant_<shortId>`, see TenantDatabaseService), because
 * Prisma bakes the schema name literally into every generated query at build time and does NOT
 * honor `search_path` or a runtime-overridden `schema=` connection param — verified empirically
 * while planning this (see ~/.claude/plans/sparkling-skipping-wombat.md, Phase 1, §6's
 * correction note) — so "one database, many schemas" cannot work with Prisma's typed client the
 * way the original plan assumed. Physical database-per-tenant is the real mechanism instead.
 *
 * This class is therefore a small CACHE of PrismaClient instances, one per tenant database, built
 * lazily on first use — not a PrismaClient itself. `withTenant`/`withOutlet` keep the exact same
 * public signature every call site already uses; only their internals changed (resolve which
 * tenant database to hit, instead of `SET LOCAL app.tenant_id` on one shared connection).
 * `app.outlet_id` is still set via `SET LOCAL` exactly as before — outlet scoping is unaffected,
 * since one tenant can have multiple outlets within its own database.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  private readonly clients = new Map<string, PrismaClient>();

  constructor(private readonly auth: AuthPrismaService) {}

  private getClient(databaseName: string): PrismaClient {
    let client = this.clients.get(databaseName);
    if (!client) {
      client = new PrismaClient({ datasources: { db: { url: buildTenantDatabaseUrl(databaseName) } } });
      this.clients.set(databaseName, client);
    }
    return client;
  }

  private async resolveDatabaseName(tenantId: string): Promise<string> {
    const tenant = await this.auth.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { businessDatabaseName: true },
    });
    if (!tenant.businessDatabaseName) {
      throw new Error(`Tenant ${tenantId} has no provisioned business database yet.`);
    }
    return tenant.businessDatabaseName;
  }

  /** `tenantId` is always `Tenant.id` (SessionUser.tenantId) — a user belongs to one tenant. */
  async withTenant<T>(
    tenantId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const client = this.getClient(await this.resolveDatabaseName(tenantId));
    return client.$transaction((tx) => fn(tx));
  }

  /**
   * Module 01 (Floor Plan + Table Management) and anything else genuinely outlet-scoped — sets
   * `app.outlet_id` for the transaction, matching the outlet-only RLS policy on
   * `floors`/`dining_tables`/`orders`/`bills`/etc. within this tenant's own database (tenant-level
   * RLS no longer exists — isolation is physical). Callers must still verify the outlet actually
   * belongs to the tenant before calling this.
   */
  async withOutlet<T>(
    tenantId: string,
    outletId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const client = this.getClient(await this.resolveDatabaseName(tenantId));
    return client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.outlet_id', ${outletId}, true)`;
      return fn(tx);
    });
  }

  async onModuleDestroy() {
    await Promise.all([...this.clients.values()].map((c) => c.$disconnect()));
  }
}

/** Swaps the database name in BUSINESS_RUNTIME_DATABASE_URL — same host/role/credentials, every
 *  tenant database lives on the same cluster as `restro_app`. */
function buildTenantDatabaseUrl(databaseName: string): string {
  const base = process.env.BUSINESS_RUNTIME_DATABASE_URL;
  if (!base) throw new Error('BUSINESS_RUNTIME_DATABASE_URL is not configured.');
  const url = new URL(base);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

export { buildTenantDatabaseUrl };
