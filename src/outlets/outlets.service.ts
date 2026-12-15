import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import type { Prisma } from '../../generated/prisma/index.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { isImageKitConfigured, uploadSingleImage } from '../media/imagekit.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';

export interface OutletFields {
  name?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  phone?: string;
  timezone?: string;
  currency?: string;
  gstin?: string;
  fssaiNumber?: string;
  businessHours?: string;
  legalBusinessName?: string;
  businessEmail?: string;
  website?: string;
  pan?: string;
  businessType?: string;
  businessLogoUrl?: string;
}

const MANAGE = 'outlets:manage';
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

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
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.state !== undefined ? { state: input.state } : {}),
          ...(input.pincode !== undefined ? { pincode: input.pincode } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.currency !== undefined ? { currency: input.currency } : {}),
          ...(input.gstin !== undefined ? { gstin: input.gstin } : {}),
          ...(input.fssaiNumber !== undefined ? { fssaiNumber: input.fssaiNumber } : {}),
          ...(input.businessHours !== undefined ? { businessHours: input.businessHours } : {}),
          ...(input.legalBusinessName !== undefined ? { legalBusinessName: input.legalBusinessName } : {}),
          ...(input.businessEmail !== undefined ? { businessEmail: input.businessEmail } : {}),
          ...(input.website !== undefined ? { website: input.website } : {}),
          ...(input.pan !== undefined ? { pan: input.pan } : {}),
          ...(input.businessType !== undefined ? { businessType: input.businessType } : {}),
          ...(input.businessLogoUrl !== undefined ? { businessLogoUrl: input.businessLogoUrl } : {}),
          updatedAt: new Date(),
        },
      }),
    );
  }

  async getTenant(tenantId: string) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    return { id: t.id, businessName: t.businessName, displayId: t.displayId };
  }

  async updateTenant(tenantId: string, actorUserId: string, businessName: string) {
    await this.permissions.assertAnyOutletPermission(actorUserId, tenantId, MANAGE);
    const t = await this.prisma.tenant.update({ where: { id: tenantId }, data: { businessName, updatedAt: new Date() } });
    return { id: t.id, businessName: t.businessName, displayId: t.displayId };
  }

  /** Picks the outlet's website theme. Locked once the public URL has been generated
   * (storefrontStatus "ready" + a slug): after that the theme is permanent — enforced here, so a
   * stale tab or a direct API call can't change it. */
  async selectTheme(tenantId: string, outletId: string, themeId: string) {
    const outlet = await this.outletScope.assertOutlet(tenantId, outletId);
    if (!themeId.trim()) throw new ApiException(400, 'INVALID_INPUT', 'themeId is required.');
    if (outlet.storefrontStatus === 'ready' && outlet.storefrontSlug && outlet.themeId !== themeId.trim()) {
      throw new ApiException(409, 'THEME_LOCKED', "Your website's public URL has already been generated, so the theme is locked and can't be changed.");
    }
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.outlet.update({ where: { id: outletId }, data: { themeId: themeId.trim(), updatedAt: new Date() } }),
    );
  }

  /** Business logo (single slot per outlet, overwritten on re-upload). `null` removes it. */
  async setLogo(tenantId: string, outletId: string, actorUserId: string, buffer: Buffer | null) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(actorUserId, tenantId, outletId, MANAGE);
    let url: string | null = null;
    if (buffer) {
      if (!isImageKitConfigured()) throw new ApiException(503, 'STORAGE_NOT_CONFIGURED', "Photo storage isn't configured.");
      url = await uploadSingleImage('logos', outletId, buffer, 'w-800,h-800,c-at_max');
    }
    return this.prisma.withTenant(tenantId, (tx) =>
      tx.outlet.update({ where: { id: outletId }, data: { businessLogoUrl: url, updatedAt: new Date() } }),
    );
  }

  /** Ported from the old schema's storefront_sites table / "My Website" screen
   * (app/api/site/provision/route.ts) — now per-outlet instead of one flat row per tenant. Marks
   * `ready` immediately: there's no actual site-generation step here (unlike the old schema's
   * async provisioning, which could end in `error`), since the PUBLIC /site/<slug> rendering
   * route this would feed doesn't exist in this backend yet — see the schema's own comment on
   * why that's a deliberately separate, not-yet-built piece. */
  async provisionStorefront(tenantId: string, outletId: string, actorUserId: string, input: { slug: string; themeId?: string }) {
    const outlet = await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(actorUserId, tenantId, outletId, MANAGE);
    const themeId = input.themeId?.trim() || outlet.themeId;
    if (!themeId) throw new ApiException(409, 'NO_THEME', 'Pick a theme in Website Themes first.');
    if (outlet.storefrontStatus === 'ready' && outlet.themeId && themeId !== outlet.themeId) {
      throw new ApiException(409, 'THEME_LOCKED', "Your website's public URL has already been generated, so the theme is locked and can't be changed.");
    }
    const slug = input.slug.trim().toLowerCase();
    if (!SLUG_RE.test(slug)) {
      throw new ApiException(400, 'INVALID_SLUG', 'Slug must be lowercase letters, numbers, and hyphens, 1-40 characters.');
    }

    return this.prisma.withTenant(tenantId, async (tx) => {
      // This pre-check runs through withTenant (RLS-scoped to this tenant's own rows), so it can
      // never see another tenant's outlet already holding this slug — but Outlet.storefrontSlug
      // is a GLOBAL unique constraint (schema.prisma), not tenant-scoped. A same-tenant collision
      // is caught here; a cross-tenant one instead hits that DB constraint below and must be
      // caught there too, or it surfaces as an opaque 500 instead of this same 409.
      const taken = await tx.outlet.findFirst({ where: { storefrontSlug: slug, id: { not: outletId } } });
      if (taken) throw new ApiException(409, 'SLUG_TAKEN', 'This website address is already in use.');

      try {
        return await tx.outlet.update({
          where: { id: outletId },
          data: {
            storefrontSlug: slug,
            storefrontStatus: 'ready',
            themeId,
            updatedAt: new Date(),
          },
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ApiException(409, 'SLUG_TAKEN', 'This website address is already in use.');
        throw err;
      }
    });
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

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}
