import { Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { ApiException } from '../common/envelope/api.exception.js';
import { OWNER_ROLE_NAME } from '../floor-plan/permissions.service.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';

export interface InviteStaffInput {
  name: string;
  email: string;
  password: string;
  roleId: string;
}

const STAFF_INCLUDE = {
  user: { select: { id: true, name: true, email: true, status: true } },
  role: { select: { id: true, name: true } },
} as const;

/**
 * None of User/Role/Permission/RolePermission/UserOutletRole have RLS (reachable only via a join
 * to a table that already enforces isolation — see the RLS migration's own comment, and
 * PermissionsService's identical reasoning), so this queries AuthPrismaService directly, no
 * withTenant/withOutlet needed. These tables live in the shared auth database, not a tenant's own
 * physical business database — unlike every other module built this session.
 */
@Injectable()
export class StaffService {
  constructor(private readonly prisma: AuthPrismaService) {}

  // `outlets` has RLS (app.tenant_id) — a direct query with no withTenant silently comes back
  // null (RLS filtering, not a real "not found"), same footgun PermissionsService's own comments
  // warn about. Caught by actually testing this against a live tenant, not by the build.
  private async assertOutlet(tenantId: string, outletId: string) {
    const outlet = await this.prisma.withTenant(tenantId, (tx) => tx.outlet.findFirst({ where: { id: outletId, tenantId } }));
    if (!outlet) throw new ApiException(404, 'OUTLET_NOT_FOUND', 'Outlet not found.');
  }

  async listStaff(tenantId: string, outletId: string) {
    await this.assertOutlet(tenantId, outletId);
    return this.prisma.userOutletRole.findMany({ where: { outletId }, include: STAFF_INCLUDE });
  }

  /** Global roles (tenantId: null, seeded once — "Owner") plus any this tenant has of its own.
   * Custom per-tenant roles aren't creatable yet (no endpoint for it) — this just lists what
   * exists, same read-only scope as the old schema's fixed 8-role list, but backed by the real
   * granular Permission model instead of an unenforced flat string. */
  async listRoles(tenantId: string) {
    return this.prisma.role.findMany({
      where: { OR: [{ tenantId: null }, { tenantId }] },
      include: { permissions: { include: { permission: { select: { key: true } } } } },
      orderBy: { name: 'asc' },
    });
  }

  async inviteStaff(tenantId: string, outletId: string, input: InviteStaffInput) {
    await this.assertOutlet(tenantId, outletId);
    const name = input.name?.trim();
    const email = input.email?.trim().toLowerCase();
    if (!name) throw new ApiException(400, 'INVALID_INPUT', 'name is required.');
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new ApiException(400, 'INVALID_INPUT', 'A valid email is required.');
    if (!input.password || input.password.length < 8) throw new ApiException(400, 'INVALID_PASSWORD', 'Password must be at least 8 characters.');

    const role = await this.prisma.role.findFirst({ where: { id: input.roleId, OR: [{ tenantId: null }, { tenantId }] } });
    if (!role) throw new ApiException(400, 'ROLE_NOT_FOUND', 'Role not found.');

    let user = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
    if (user && user.tenantId !== tenantId) {
      throw new ApiException(409, 'EMAIL_IN_USE', 'This email already belongs to a different business.');
    }
    if (!user) {
      const passwordHash = await bcrypt.hash(input.password, 10);
      user = await this.prisma.user.create({ data: { tenantId, name, email, passwordHash } });
    }

    const existing = await this.prisma.userOutletRole.findFirst({ where: { userId: user.id, outletId } });
    if (existing) throw new ApiException(409, 'ALREADY_STAFF', 'This person already has a role at this outlet.');

    await this.prisma.userOutletRole.create({ data: { userId: user.id, outletId, roleId: role.id } });
    return this.prisma.userOutletRole.findFirstOrThrow({ where: { userId: user.id, outletId, roleId: role.id }, include: STAFF_INCLUDE });
  }

  async updateStaffRole(tenantId: string, outletId: string, userId: string, roleId: string) {
    await this.assertOutlet(tenantId, outletId);
    const role = await this.prisma.role.findFirst({ where: { id: roleId, OR: [{ tenantId: null }, { tenantId }] } });
    if (!role) throw new ApiException(400, 'ROLE_NOT_FOUND', 'Role not found.');

    const existing = await this.prisma.userOutletRole.findFirst({ where: { userId, outletId }, include: { user: true } });
    if (!existing || existing.user.tenantId !== tenantId) throw new ApiException(404, 'STAFF_NOT_FOUND', 'This person has no role at this outlet.');

    await this.prisma.userOutletRole.deleteMany({ where: { userId, outletId } });
    await this.prisma.userOutletRole.create({ data: { userId, outletId, roleId } });
    return this.prisma.userOutletRole.findFirstOrThrow({ where: { userId, outletId, roleId }, include: STAFF_INCLUDE });
  }

  async removeStaff(tenantId: string, outletId: string, userId: string) {
    await this.assertOutlet(tenantId, outletId);
    const existing = await this.prisma.userOutletRole.findFirst({ where: { userId, outletId }, include: { user: true, role: true } });
    if (!existing || existing.user.tenantId !== tenantId) throw new ApiException(404, 'STAFF_NOT_FOUND', 'This person has no role at this outlet.');

    if (existing.role.name === OWNER_ROLE_NAME) {
      const otherOwners = await this.prisma.userOutletRole.count({
        where: { outletId, role: { name: OWNER_ROLE_NAME }, userId: { not: userId } },
      });
      if (otherOwners === 0) throw new ApiException(409, 'LAST_OWNER', 'Cannot remove the only Owner for this outlet.');
    }

    await this.prisma.userOutletRole.deleteMany({ where: { userId, outletId } });
  }
}
