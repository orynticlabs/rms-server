import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';

const TEMPLATE_DIR = join(process.cwd(), 'prisma', 'business-tenant-template');

/**
 * Creates a brand-new, physically isolated Postgres database for one tenant's business data —
 * see PrismaService's header comment for why this is database-per-tenant rather than
 * schema-per-tenant. Called once, at tenant onboarding (ProvisioningService#provisionTenant).
 *
 * Every tenant database is structurally identical: the exact SQL in
 * prisma/business-tenant-template/ (a trimmed copy of prisma/business/migrations/*, with
 * tenant_id and its RLS dropped — see that directory's own comments), replayed via raw `pg`
 * rather than Prisma Migrate (there is no migrations history to track per tenant database; the
 * template IS the full schema, applied once).
 */
@Injectable()
export class TenantDatabaseService {
  async provisionTenantDatabase(): Promise<string> {
    const databaseName = `rms_tenant_${randomBytes(4).toString('hex')}`;

    const superUrl = requireEnv('BUSINESS_DATABASE_URL');
    const admin = new Client({ connectionString: superUrl });
    await admin.connect();
    try {
      // CREATE DATABASE cannot run inside a transaction block / template literal with params —
      // the name is our own randomBytes hex, never user input, so straight interpolation is safe.
      await admin.query(`CREATE DATABASE "${databaseName}"`);
    } finally {
      await admin.end();
    }

    const dbUrl = new URL(superUrl);
    dbUrl.pathname = `/${databaseName}`;
    const target = new Client({ connectionString: dbUrl.toString() });
    await target.connect();
    try {
      await target.query(readFileSync(join(TEMPLATE_DIR, '01_init.sql'), 'utf8'));
      await target.query(readFileSync(join(TEMPLATE_DIR, '02_rls.sql'), 'utf8'));
      await grantRestroApp(target, databaseName);
    } finally {
      await target.end();
    }

    return databaseName;
  }
}

/** Same grants already proven on restaurant_cafe_business this session (CONNECT/USAGE/table
 *  CRUD + ALTER DEFAULT PRIVILEGES so future tables in this database are covered too) — replayed
 *  per tenant database since `restro_app` is cluster-wide but grants are per-database. */
async function grantRestroApp(client: Client, databaseName: string) {
  await client.query(`GRANT CONNECT ON DATABASE "${databaseName}" TO restro_app`);
  await client.query('GRANT USAGE ON SCHEMA public TO restro_app');
  await client.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restro_app');
  await client.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restro_app');
  await client.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO restro_app');
  await client.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO restro_app');
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}
