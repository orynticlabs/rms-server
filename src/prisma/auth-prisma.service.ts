import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '../../generated/prisma-auth/index.js';

/**
 * Runtime Prisma client for the AUTH database (Tenant/Outlet/User/Role/Permission/
 * RolePermission/UserOutletRole/Session/RefreshToken/Device/Plan/FeatureEntitlement/RateLimit/
 * Subscription) — a dedicated Neon project ("restaurant-cafe-auth"), separate from the local
 * `restaurant_cafe_business` database every other model lives in (see PrismaService). Always
 * connects as `restro_app` (AUTH_RUNTIME_DATABASE_URL, NOBYPASSRLS), never the DDL/superuser
 * connection Prisma Migrate uses. Mirrors PrismaService#withTenant exactly — RLS on `outlets`/
 * `subscriptions` here checks `app.tenant_id` the same way.
 */
@Injectable()
export class AuthPrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const url = process.env.AUTH_RUNTIME_DATABASE_URL;
    if (!url) throw new Error('AUTH_RUNTIME_DATABASE_URL is not configured.');
    super({ datasources: { db: { url } } });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /** Same contract as PrismaService#withTenant, against the auth database. */
  async withTenant<T>(
    tenantId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      return fn(tx);
    });
  }
}
