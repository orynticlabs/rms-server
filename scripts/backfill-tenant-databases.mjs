// Phase 1 one-time backfill: moves each existing dev tenant's rows out of the shared
// `restaurant_cafe_business` database into its own freshly-provisioned database
// (database-per-tenant — see src/prisma/prisma.service.ts and ~/.claude/plans/
// sparkling-skipping-wombat.md Phase 1 §6). Run with:
//   set -a && source .env && set +a && node scripts/backfill-tenant-databases.mjs
//
// Source rows are read filtered by the OLD `tenant_id` column (still present in
// restaurant_cafe_business, dropped only from the new per-tenant template) and written into the
// new database with every column EXCEPT tenant_id, preserving original primary keys exactly (no
// id remapping) so foreign keys stay valid without any translation table.
//
// `restaurant_cafe_business` is left untouched — nothing here deletes or mutates it. Safe to
// re-run against a tenant that failed partway only after manually dropping its partial database
// first (this script does not attempt idempotent re-entry).

import { randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { Client } from 'pg';
import { PrismaClient as AuthPrismaClient } from '../generated/prisma-auth/index.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(__dirname, '..');
const TEMPLATE_DIR = join(ROOT, 'prisma', 'business-tenant-template');

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not configured.`);
  return v;
}

async function provisionTenantDatabase(superUrl) {
  const databaseName = `rms_tenant_${randomBytes(4).toString('hex')}`;
  const admin = new Client({ connectionString: superUrl });
  await admin.connect();
  try {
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
    await target.query(`GRANT CONNECT ON DATABASE "${databaseName}" TO restro_app`);
    await target.query('GRANT USAGE ON SCHEMA public TO restro_app');
    await target.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restro_app');
    await target.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restro_app');
    await target.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO restro_app');
    await target.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO restro_app');
  } finally {
    await target.end();
  }
  return databaseName;
}

/** Copies all rows from `table`, filtered by tenant_id, into `target`, dropping the tenant_id
 *  column. Returns the copied rows (with tenant_id stripped) for callers that need child-table
 *  filtering by parent id. `overrides` lets a caller null out a column before insert (used for
 *  orders.bill_id, to break the orders<->bills circular FK — patched back in afterward). */
async function copyTenantScoped(source, target, table, tenantId, overrides = {}) {
  const { rows } = await source.query(`SELECT * FROM "${table}" WHERE tenant_id = $1`, [tenantId]);
  const copied = [];
  for (const row of rows) {
    const { tenant_id, ...rest } = row;
    for (const [col, val] of Object.entries(overrides)) rest[col] = val;
    const cols = Object.keys(rest);
    const values = Object.values(rest);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    await target.query(
      `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})`,
      values,
    );
    copied.push(row);
  }
  return copied;
}

/** For join/audit tables with NO tenant_id of their own — copies every row whose foreign key is
 *  in `parentIds` (already tenant-scoped by the time this runs). */
async function copyChildTable(source, target, table, fkColumn, parentIds) {
  if (parentIds.length === 0) return [];
  const { rows } = await source.query(`SELECT * FROM "${table}" WHERE "${fkColumn}" = ANY($1)`, [parentIds]);
  for (const row of rows) {
    const cols = Object.keys(row);
    const values = Object.values(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    await target.query(
      `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})`,
      values,
    );
  }
  return rows;
}

async function backfillTenant(source, superUrl, tenant) {
  console.log(`\n=== Tenant ${tenant.businessName} (${tenant.id}) ===`);
  const databaseName = await provisionTenantDatabase(superUrl);
  console.log(`  provisioned database: ${databaseName}`);

  const targetUrl = new URL(superUrl);
  targetUrl.pathname = `/${databaseName}`;
  const target = new Client({ connectionString: targetUrl.toString() });
  await target.connect();

  try {
    const floors = await copyTenantScoped(source, target, 'floors', tenant.id);
    const areas = await copyTenantScoped(source, target, 'dining_areas', tenant.id);
    const tables = await copyTenantScoped(source, target, 'dining_tables', tenant.id);
    const sessions = await copyTenantScoped(source, target, 'table_sessions', tenant.id);
    await copyChildTable(source, target, 'table_session_tables', 'session_id', sessions.map((s) => s.id));
    await copyTenantScoped(source, target, 'table_qr_codes', tenant.id);
    await copyTenantScoped(source, target, 'table_transfers', tenant.id);

    const categories = await copyTenantScoped(source, target, 'categories', tenant.id);
    const products = await copyTenantScoped(source, target, 'products', tenant.id);
    await copyTenantScoped(source, target, 'product_variants', tenant.id);
    const groups = await copyTenantScoped(source, target, 'modifier_groups', tenant.id);
    await copyTenantScoped(source, target, 'modifiers', tenant.id);
    await copyChildTable(source, target, 'product_modifier_groups', 'product_id', products.map((p) => p.id));

    // orders.bill_id is nullable and points at a table we haven't copied yet (bills, below) —
    // insert with bill_id forced NULL, then patch it back after bills exist.
    const { rows: ordersRaw } = await source.query('SELECT * FROM "orders" WHERE tenant_id = $1', [tenant.id]);
    const orders = await copyTenantScoped(source, target, 'orders', tenant.id, { bill_id: null });
    const orderItems = await copyTenantScoped(source, target, 'order_items', tenant.id);
    await copyChildTable(source, target, 'order_item_modifiers', 'order_item_id', orderItems.map((i) => i.id));
    await copyChildTable(source, target, 'order_status_history', 'order_id', orders.map((o) => o.id));

    await copyTenantScoped(source, target, 'kds_stations', tenant.id);
    await copyTenantScoped(source, target, 'product_stations', tenant.id);
    const tickets = await copyTenantScoped(source, target, 'kitchen_tickets', tenant.id);
    await copyChildTable(source, target, 'kitchen_ticket_items', 'ticket_id', tickets.map((t) => t.id));

    await copyTenantScoped(source, target, 'tax_rules', tenant.id);
    await copyTenantScoped(source, target, 'service_charge_rules', tenant.id);
    await copyTenantScoped(source, target, 'bills', tenant.id);
    await copyTenantScoped(source, target, 'payments', tenant.id);
    await copyTenantScoped(source, target, 'refunds', tenant.id);
    await copyTenantScoped(source, target, 'cashier_shifts', tenant.id);

    // Patch orders.bill_id back in now that bills exist.
    for (const o of ordersRaw) {
      if (o.bill_id) await target.query('UPDATE "orders" SET bill_id = $1 WHERE id = $2', [o.bill_id, o.id]);
    }

    // Row-count verification: old (minus tenant filter mismatch impossible since we filtered by
    // tenant_id) vs new, per table.
    const tablesToVerify = [
      'floors', 'dining_areas', 'dining_tables', 'table_sessions', 'table_session_tables',
      'table_qr_codes', 'table_transfers', 'categories', 'products', 'product_variants',
      'modifier_groups', 'modifiers', 'product_modifier_groups', 'orders', 'order_items',
      'order_item_modifiers', 'order_status_history', 'kds_stations', 'product_stations',
      'kitchen_tickets', 'kitchen_ticket_items', 'tax_rules', 'service_charge_rules', 'bills',
      'payments', 'refunds', 'cashier_shifts',
    ];
    let allMatch = true;
    for (const table of tablesToVerify) {
      const oldCount = await countOld(source, table, tenant.id, { floors, areas, tables, sessions, categories, products, groups, orders, orderItems, tickets });
      const { rows } = await target.query(`SELECT count(*)::int AS c FROM "${table}"`);
      const newCount = rows[0].c;
      if (oldCount !== newCount) {
        allMatch = false;
        console.log(`  MISMATCH ${table}: old=${oldCount} new=${newCount}`);
      } else {
        console.log(`  ok ${table}: ${newCount}`);
      }
    }

    return { databaseName, allMatch };
  } finally {
    await target.end();
  }
}

async function countOld(source, table, tenantId, parents) {
  const hasTenantId = ![
    'table_session_tables', 'product_modifier_groups', 'order_item_modifiers',
    'order_status_history', 'kitchen_ticket_items',
  ].includes(table);
  if (hasTenantId) {
    const { rows } = await source.query(`SELECT count(*)::int AS c FROM "${table}" WHERE tenant_id = $1`, [tenantId]);
    return rows[0].c;
  }
  const fkMap = {
    table_session_tables: ['session_id', parents.sessions],
    product_modifier_groups: ['product_id', parents.products],
    order_item_modifiers: ['order_item_id', parents.orderItems],
    order_status_history: ['order_id', parents.orders],
    kitchen_ticket_items: ['ticket_id', parents.tickets],
  };
  const [fk, parentRows] = fkMap[table];
  const ids = parentRows.map((r) => r.id);
  if (ids.length === 0) return 0;
  const { rows } = await source.query(`SELECT count(*)::int AS c FROM "${table}" WHERE "${fk}" = ANY($1)`, [ids]);
  return rows[0].c;
}

async function main() {
  const authUrl = requireEnv('AUTH_DATABASE_URL');
  const superUrl = requireEnv('BUSINESS_DATABASE_URL');

  const auth = new AuthPrismaClient({ datasources: { db: { url: authUrl } } });
  const tenants = await auth.tenant.findMany({ where: { businessDatabaseName: null } });
  console.log(`Found ${tenants.length} tenant(s) without a business database.`);

  const source = new Client({ connectionString: superUrl });
  await source.connect();

  let anyMismatch = false;
  try {
    for (const tenant of tenants) {
      const { databaseName, allMatch } = await backfillTenant(source, superUrl, tenant);
      if (!allMatch) {
        anyMismatch = true;
        console.log(`  NOT setting businessDatabaseName for ${tenant.id} — row count mismatch, needs manual review.`);
        continue;
      }
      await auth.tenant.update({ where: { id: tenant.id }, data: { businessDatabaseName: databaseName } });
      console.log(`  tenant ${tenant.id} -> businessDatabaseName = ${databaseName}`);
    }
  } finally {
    await source.end();
    await auth.$disconnect();
  }

  console.log(anyMismatch ? '\nDONE WITH MISMATCHES — review above before relying on this backfill.' : '\nAll tenants backfilled and verified.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
