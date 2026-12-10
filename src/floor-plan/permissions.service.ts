import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';

/** Must match scripts/seed-permissions.mjs's OWNER_ROLE_NAME. */
export const OWNER_ROLE_NAME = 'Owner';

/**
 * First real enforcement of the RBAC schema that's existed, unmodeled-but-unenforced, since
 * Phase 1 (see the Module 01 audit). None of Role/Permission/RolePermission/UserOutletRole have
 * RLS (reachable only via a join to a table that already enforces isolation), so these queries
 * run directly on `this.prisma`, no withTenant/withOutlet needed.
 */
@Injectable()
export class PermissionsService {
  constructor(private readonly prisma: AuthPrismaService) {}

  async hasOutletPermission(userId: string, outletId: string, permissionKey: string): Promise<boolean> {
    const match = await this.prisma.userOutletRole.findFirst({
      where: {
        userId,
        outletId,
        role: { permissions: { some: { permission: { key: permissionKey } } } },
      },
    });
    return match !== null;
  }

  /**
   * Plan-aware gate (Phase 4) — layered on top of the role check above. **No `Subscription` row
   * for this tenant → fail OPEN (allow)**: deliberate, not an oversight. Every tenant created
   * before Console's entitlement push existed (the 6 original dev tenants, anything made by hand)
   * has no Subscription row, and a hard-deny here would silently break them the moment this
   * shipped. Enforcement only engages once a real plan has actually been pushed for that tenant.
   */
  async hasEntitlement(tenantId: string, featureKey: string): Promise<boolean> {
    // subscriptions has tenant_isolation RLS — without app.tenant_id set via withTenant, this
    // would silently come back null (not an error) and hasEntitlement would ALWAYS fail-open,
    // defeating enforcement entirely. Caught by actually testing this end-to-end, not by the build.
    const subscription = await this.prisma.withTenant(tenantId, (tx) =>
      tx.subscription.findUnique({
        where: { tenantId },
        include: { plan: { include: { entitlements: true } } },
      }),
    );
    if (!subscription) return true;
    return subscription.plan.entitlements.some((e) => e.key === featureKey);
  }

  async assertOutletPermission(userId: string, tenantId: string, outletId: string, permissionKey: string): Promise<void> {
    const allowed = await this.hasOutletPermission(userId, outletId, permissionKey);
    if (!allowed) {
      throw new ApiException(403, 'FORBIDDEN', `Missing permission "${permissionKey}" for this outlet.`);
    }
    const entitled = await this.hasEntitlement(tenantId, permissionKey);
    if (!entitled) {
      throw new ApiException(403, 'PLAN_RESTRICTED', `Your current plan does not include "${permissionKey}".`);
    }
  }

  /** For tenant-wide resources with no outlet of their own (Module 02's catalog) — true if the
   * user holds this permission on *any* outlet belonging to the tenant. A user who manages at
   * least one outlet can manage the shared catalog; there's no per-outlet catalog to scope to.
   *
   * The `outlet: { tenantId }` nested filter joins the RLS-protected `outlets` table — without
   * `app.tenant_id` set, that join would silently match zero rows (RLS, not a real "no access"
   * answer) and this would wrongly deny every user. Wrapped in `withTenant` for exactly that
   * reason — same footgun `tenant-db.ts`/`PrismaService` warn about elsewhere. */
  async hasAnyOutletPermission(userId: string, tenantId: string, permissionKey: string): Promise<boolean> {
    const match = await this.prisma.withTenant(tenantId, (tx) =>
      tx.userOutletRole.findFirst({
        where: {
          userId,
          outlet: { tenantId },
          role: { permissions: { some: { permission: { key: permissionKey } } } },
        },
      }),
    );
    return match !== null;
  }

  async assertAnyOutletPermission(userId: string, tenantId: string, permissionKey: string): Promise<void> {
    const allowed = await this.hasAnyOutletPermission(userId, tenantId, permissionKey);
    if (!allowed) {
      throw new ApiException(403, 'FORBIDDEN', `Missing permission "${permissionKey}".`);
    }
    const entitled = await this.hasEntitlement(tenantId, permissionKey);
    if (!entitled) {
      throw new ApiException(403, 'PLAN_RESTRICTED', `Your current plan does not include "${permissionKey}".`);
    }
  }
}
