import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '../../generated/prisma/index.js';

/**
 * The ONE Prisma client for the whole RMS: database `postgres`, schema
 * `restaurant_cafe_management_os` (RUNTIME_DATABASE_URL, role `restro_app`, NOBYPASSRLS — never
 * the owner/DDL connection Prisma Migrate uses). Identity tables (tenants/users/sessions/...)
 * and business tables (menu/orders/floor/billing/...) all live here; tenant isolation is
 * row-level (tenant_id + RLS), not physical. Kept under this class name because many services
 * inject it for identity lookups; PrismaService wraps it for tenant/outlet-scoped work.
 */
@Injectable()
export class AuthPrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const url = process.env.RUNTIME_DATABASE_URL;
    if (!url) throw new Error('RUNTIME_DATABASE_URL is not configured.');
    super({ datasources: { db: { url } } });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /** Runs `fn` in a transaction with `app.tenant_id` set, so RLS scopes every query to it. */
  async withTenant<T>(tenantId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      return fn(tx);
    });
  }
}
