// Bootstraps a Tenant + default Outlet + User in the restaurant_cafe_management database.
//
// There is no "migrate the legacy account" step to run here — the old
// restaurant_cafe_management_os.users table (../restaurant-cafe-frontend, the `postgres` db) was
// checked and is empty; nothing exists to carry over. This is a fresh bootstrap instead, mirroring
// restaurant-cafe-frontend/scripts/create-admin-user.mjs's shape for the new Tenant/Outlet/User
// model. Idempotent on email: re-running with the same email updates the password instead of
// erroring.
//
// Run with: node --env-file=.env scripts/create-admin-user.mjs <email> <password> ["Business Name"] ["Owner Name"]

import bcrypt from 'bcryptjs';
import { PrismaClient } from '../generated/prisma-auth/index.js';

const [email, password, businessName, ownerName] = process.argv.slice(2);
if (!email || !password) {
  console.error(
    'Usage: node --env-file=.env scripts/create-admin-user.mjs <email> <password> ["Business Name"] ["Owner Name"]',
  );
  process.exit(1);
}

const connectionString = process.env.AUTH_RUNTIME_DATABASE_URL;
if (!connectionString) {
  console.error('AUTH_RUNTIME_DATABASE_URL is not set.');
  process.exit(1);
}

const prisma = new PrismaClient({ datasources: { db: { url: connectionString } } });
const passwordHash = await bcrypt.hash(password, 10);
const normalizedEmail = email.trim().toLowerCase();

const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
if (existing) {
  await prisma.user.update({ where: { id: existing.id }, data: { passwordHash, updatedAt: new Date() } });
  console.log(`User updated: ${normalizedEmail} (${existing.id})`);
} else {
  const tenant = await prisma.tenant.create({
    data: {
      businessName: businessName || 'My Restaurant',
      slug: `tenant-${Date.now()}`,
    },
  });
  const { outlet, user } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;
    const outlet = await tx.outlet.create({ data: { tenantId: tenant.id, name: 'Main Outlet', isDefault: true } });
    const user = await tx.user.create({
      data: {
        tenantId: tenant.id,
        name: ownerName || normalizedEmail.split('@')[0],
        email: normalizedEmail,
        passwordHash,
      },
    });
    return { outlet, user };
  });

  // Owner role for the new outlet — see seed-permissions.mjs. Role/UserOutletRole have no RLS.
  const ownerRole = await prisma.role.findFirst({ where: { tenantId: null, name: 'Owner' } });
  if (ownerRole) {
    await prisma.userOutletRole.create({ data: { userId: user.id, outletId: outlet.id, roleId: ownerRole.id } });
  } else {
    console.warn('No "Owner" role found — run scripts/seed-permissions.mjs first for Module 01 RBAC to work for this user.');
  }

  console.log(`Tenant ready: ${tenant.businessName} (${tenant.id})`);
  console.log(`User ready: ${user.email} (${user.id})`);
}

await prisma.$disconnect();
