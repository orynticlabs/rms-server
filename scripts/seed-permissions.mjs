// Seeds the system-wide "Owner" role + the Permission rows Module 01 (Floor Plan + Table
// Management) actually checks — see src/floor-plan/permissions.service.ts. Idempotent: safe to
// re-run. Run with: node --env-file=.env scripts/seed-permissions.mjs
//
// Why this exists: RBAC (Role/Permission/RolePermission/UserOutletRole) was modeled in Phase 1
// but nothing ever created a row in any of these tables — ProvisioningService/
// create-admin-user.mjs only ever created a Tenant+Outlet+User, no Role/UserOutletRole. Without
// this seed (and the matching change in both of those), the new OutletPermissionGuard would
// reject every single user, including the one who just registered — a total lockout, not a
// real access-control boundary. None of these tables have RLS (reachable only via a join to a
// table that already enforces isolation — see the RLS migration's own comment), so this script
// (and the runtime check) query them directly, no withTenant/withOutlet needed.

import { PrismaClient } from '../generated/prisma-auth/index.js';

const connectionString = process.env.AUTH_RUNTIME_DATABASE_URL;
if (!connectionString) {
  console.error('AUTH_RUNTIME_DATABASE_URL is not set.');
  process.exit(1);
}

const prisma = new PrismaClient({ datasources: { db: { url: connectionString } } });

export const OWNER_ROLE_NAME = 'Owner';
export const PERMISSION_KEYS = [
  'tables:manage',
  'tables:transfer',
  'tables:merge',
  'tables:delete',
  // Module 02 Phase 1 (Product Catalog):
  'catalog:manage',
  // Module 02 Phase 2 (Order Taking) — order creation/listing/status updates are open to any
  // signed-in staff (matches the old frontend's requireUser()-only gate on order routes);
  // only voiding a fired item is permission-gated, per the research finding that every
  // surveyed POS requires manager approval to void.
  'orders:void',
  // Module 02 Phase 3 (KOT/KDS) — configuring stations and product routing is admin config
  // (gated); updating a ticket's own status (new/preparing/ready) is a kitchen staff's everyday
  // action and stays open, same reasoning as order status updates above.
  'kitchen:manage',
  // Module 02 Phase 4 (Billing) — configuring tax/service-charge RATES is gated (financial
  // config); creating a bill itself ("print the check") is an everyday staff action and stays
  // open, same reasoning as every other operational-vs-config split in this module.
  'billing:manage',
  // Module 02 Phase 5 (Payments) — settling a bill (taking payment) and opening/closing a
  // cashier's own shift stay open to any signed-in staff, same reasoning as createBill above;
  // only refunding a payment is gated, matching orders:void's "manager approval" precedent.
  'payments:refund',
  // Outlets (multi-location) structure — creating a new location, editing one, switching the
  // default, and deactivating/reactivating are all gated: adding/closing a whole outlet is a
  // real admin action, not an everyday one, same tier as billing:manage/catalog:manage.
  'outlets:manage',
  // Staff management — inviting someone, changing their role, or removing them is a real admin
  // action, same tier as outlets:manage/catalog:manage.
  'staff:manage',
];

async function main() {
  const permissions = [];
  for (const key of PERMISSION_KEYS) {
    const permission = await prisma.permission.upsert({
      where: { key },
      update: {},
      create: { key },
    });
    permissions.push(permission);
  }

  let ownerRole = await prisma.role.findFirst({ where: { tenantId: null, name: OWNER_ROLE_NAME } });
  if (!ownerRole) {
    ownerRole = await prisma.role.create({ data: { tenantId: null, name: OWNER_ROLE_NAME } });
  }

  for (const permission of permissions) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: ownerRole.id, permissionId: permission.id } },
      update: {},
      create: { roleId: ownerRole.id, permissionId: permission.id },
    });
  }

  console.log(`Owner role ready: ${ownerRole.id}, ${permissions.length} permissions attached.`);
}

await main();
await prisma.$disconnect();
