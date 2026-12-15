import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/index.js';
import { AuthPrismaService } from './auth-prisma.service.js';

/**
 * Tenant/outlet-scoped access to the single RMS database. Every tenant-owned table has a
 * `tenant_id` column defaulted from `app.tenant_id` and an RLS policy checking it; outlet-scoped
 * tables additionally check `app.outlet_id`. These two helpers set those per-transaction values,
 * so service code never passes tenantId into queries by hand and can't read another tenant's rows.
 */
@Injectable()
export class PrismaService {
  constructor(private readonly db: AuthPrismaService) {}

  /** `tenantId` is always `Tenant.id` (SessionUser.tenantId). */
  async withTenant<T>(tenantId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      return fn(tx);
    });
  }

  /** Outlet-scoped work (floor plan, orders, billing, KDS, stock, reservations). Callers must
   * still verify the outlet belongs to the tenant (OutletScopeService) before calling this. */
  async withOutlet<T>(
    tenantId: string,
    outletId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.outlet_id', ${outletId}, true)`;
      return fn(tx);
    });
  }
}
