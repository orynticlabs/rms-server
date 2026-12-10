import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import type { Prisma } from '../../generated/prisma-auth/index.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';

export interface OutletFields {
  name?: string;
  address?: string;
  phone?: string;
  timezone?: string;
  currency?: string;
  gstin?: string;
  fssaiNumber?: string;
  businessHours?: string;
}

const MANAGE = 'outlets:manage';

/**
 * Outlets (multi-location) structure — see the plan's market comparison. Listing is open to
 * any signed-in staff (same reasoning as every other read in this codebase); creating/editing/
 * default-switching/deactivating is gated by `outlets:manage`, matching the operational-vs-
 * config split every prior module used (billing:manage, catalog:manage, kitchen:manage).
 */
@Injectable()
export class OutletsService {
  constructor(
    private readonly prisma: AuthPrismaService,
    private readonly outletScope: OutletScopeService,
    private readonly permissions: PermissionsService,
  ) {}

  listOutlets(tenantId: string) {
    return this.prisma.withTenant(tenantId, (tx) => tx.outlet.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } }));
  }

  getOutlet(tenantId: string, outletId: string) {
    return this.outletScope.assertOutlet(tenantId, outletId);
  }

  /** For a brand-new outlet there's no existing outlet to scope the permission check to — any
   * outlet the user already manages in this tenant is enough, same reasoning
   * `hasAnyOutletPermission` was introduced for (Module 02's tenant-wide catalog). */
  async createOutlet(tenantId: string, createdByUserId: string, input: OutletFields) {
    const name = input.name?.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Outlet name is required.');
    await this.permissions.assertAnyOutletPermission(createdByUserId, tenantId, MANAGE);

    return this.prisma.withTenant(tenantId, async (tx) => {
      const outlet = await tx.outlet.create({
        data: {
          tenantId,
          name,
          address: input.address ?? '',
          phone: input.phone,
          timezone: input.timezone?.trim() || 'Asia/Kolkata',
          currency: input.currency?.trim() || 'INR',
          gstin: input.gstin,
          fssaiNumber: input.fssaiNumber,
          businessHours: input.businessHours,
        },
      });
      // Atomic with the outlet's own creation — unlike the pre-Outlets-module version of this
      // logic in ProvisioningService, which granted the role in a SEPARATE step after its own
      // transaction closed (a window where the outlet exists but nobody can manage it yet).
      await this.grantOwnerRoleAtOutlet(tx, createdByUserId, outlet.id);
      return outlet;
    });
  }

  async updateOutlet(tenantId: string, outletId: string, updatedByUserId: string, input: OutletFields) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(updatedByUserId, tenantId, outletId, MANAGE);
    if (input.name !== undefined && !input.name.trim()) {
      throw new ApiException(400, 'INVALID_NAME', 'Outlet name cannot be blank.');
    }

    return this.prisma.withTenant(tenantId, (tx) =>
      tx.outlet.update({
        where: { id: outletId },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.currency !== undefined ? { currency: input.currency } : {}),
          ...(input.gstin !== undefined ? { gstin: input.gstin } : {}),
          ...(input.fssaiNumber !== undefined ? { fssaiNumber: input.fssaiNumber } : {}),
          ...(input.businessHours !== undefined ? { businessHours: input.businessHours } : {}),
          updatedAt: new Date(),
        },
      }),
    );
  }

  async setDefaultOutlet(tenantId: string, outletId: string, actorUserId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(actorUserId, tenantId, outletId, MANAGE);

    return this.prisma.withTenant(tenantId, async (tx) => {
      await tx.outlet.updateMany({ where: { tenantId, isDefault: true }, data: { isDefault: false, updatedAt: new Date() } });
      return tx.outlet.update({ where: { id: outletId }, data: { isDefault: true, isActive: true, updatedAt: new Date() } });
    });
  }

  /** Refuses to deactivate the current default — a tenant always needs one obvious "the" outlet
   * for billing/receipts/fallback, matching every surveyed POS. Degrade, don't crash: the
   * caller has to explicitly pick a new default first, rather than this silently picking one. */
  async deactivateOutlet(tenantId: string, outletId: string, actorUserId: string) {
    const outlet = await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(actorUserId, tenantId, outletId, MANAGE);
    if (outlet.isDefault) {
      throw new ApiException(409, 'DEFAULT_OUTLET', 'Set a different outlet as default before deactivating this one.');
    }
    if (!outlet.isActive) throw new ApiException(409, 'ALREADY_INACTIVE', 'This outlet is already inactive.');

    return this.prisma.withTenant(tenantId, (tx) =>
      tx.outlet.update({ where: { id: outletId }, data: { isActive: false, updatedAt: new Date() } }),
    );
  }

  async reactivateOutlet(tenantId: string, outletId: string, actorUserId: string) {
    const outlet = await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(actorUserId, tenantId, outletId, MANAGE);
    if (outlet.isActive) throw new ApiException(409, 'ALREADY_ACTIVE', 'This outlet is already active.');

    return this.prisma.withTenant(tenantId, (tx) =>
      tx.outlet.update({ where: { id: outletId }, data: { isActive: true, updatedAt: new Date() } }),
    );
  }

  /** Shared with `ProvisioningService` — the "find the global Owner role, grant it at this
   * outlet" logic that used to be duplicated inline there. `Role`/`UserOutletRole` have no RLS
   * (see `PermissionsService`'s own header comment), so a plain transaction client is fine —
   * no `withTenant`/`withOutlet` needed for this specific write. */
  async grantOwnerRoleAtOutlet(tx: Prisma.TransactionClient, userId: string, outletId: string): Promise<void> {
    const ownerRole = await tx.role.findFirst({ where: { tenantId: null, name: 'Owner' } });
    if (!ownerRole) return;
    await tx.userOutletRole.create({ data: { userId, outletId, roleId: ownerRole.id } });
  }
}
