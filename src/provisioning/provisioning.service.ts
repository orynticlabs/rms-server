import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { OutletsService } from '../outlets/outlets.service.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';
import { TenantDatabaseService } from './tenant-database.service.js';

export interface ProvisionTenantInput {
  businessName: string;
  ownerName: string;
  email: string;
  passwordHash: string;
}

export interface ProvisionTenantResult {
  tenantId: string;
  outletId: string;
  userId: string;
  businessDatabaseName: string;
}

export interface UpdateEntitlementsInput {
  planSlug: string;
  planName: string;
  featureKeys: string[];
}

export interface CreateApiCredentialInput {
  tokenHash: string;
  scopes: string[];
  expiresAt?: Date;
}

/**
 * Same transaction shape as scripts/create-admin-user.mjs, as a reusable service — called by
 * ProvisioningController (orynticlabs-web's Catalog 360 registration flow) instead of a one-off
 * CLI invocation. Idempotent on email: an existing User just gets its password updated rather
 * than erroring, same as the script.
 */
@Injectable()
export class ProvisioningService {
  constructor(
    private readonly prisma: AuthPrismaService,
    private readonly outlets: OutletsService,
    private readonly tenantDatabase: TenantDatabaseService,
  ) {}

  async provisionTenant(input: ProvisionTenantInput): Promise<ProvisionTenantResult> {
    const email = input.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      await this.prisma.user.update({
        where: { id: existing.id },
        data: { passwordHash: input.passwordHash, updatedAt: new Date() },
      });
      // outlets has RLS — must read inside a tenant-scoped transaction, or it silently returns
      // nothing (bit us on the first pass: a plain findFirst() here always came back empty).
      const [outlet, tenant] = await Promise.all([
        this.prisma.withTenant(existing.tenantId, (tx) => tx.outlet.findFirst({ where: { tenantId: existing.tenantId } })),
        this.prisma.tenant.findUniqueOrThrow({ where: { id: existing.tenantId } }),
      ]);
      return {
        tenantId: existing.tenantId,
        outletId: outlet?.id ?? '',
        userId: existing.id,
        businessDatabaseName: tenant.businessDatabaseName ?? '',
      };
    }

    // Provisioned BEFORE the auth-side transaction below — if this fails, nothing else has been
    // created yet, so there's nothing to roll back. Database-per-tenant, see PrismaService.
    const businessDatabaseName = await this.tenantDatabase.provisionTenantDatabase();

    const tenant = await this.prisma.tenant.create({
      data: { businessName: input.businessName, slug: `tenant-${Date.now()}`, businessDatabaseName },
    });
    const { outlet, user } = await this.prisma.withTenant(tenant.id, async (tx) => {
      const outlet = await tx.outlet.create({
        data: { tenantId: tenant.id, name: 'Main Outlet', isDefault: true },
      });
      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          name: input.ownerName,
          email,
          passwordHash: input.passwordHash,
        },
      });
      // Owner role for the new outlet, in the SAME transaction as creating it — without this,
      // the new user can't pass PermissionsService's checks for their own outlet. Used to run
      // in a separate step after this transaction closed (a window where the outlet existed
      // but nobody could manage it yet); now shared with OutletsService.createOutlet and
      // atomic with outlet creation, fixed while touching this during the Outlets module work.
      await this.outlets.grantOwnerRoleAtOutlet(tx, user.id, outlet.id);
      return { outlet, user };
    });

    return { tenantId: tenant.id, outletId: outlet.id, userId: user.id, businessDatabaseName };
  }

  /**
   * Pushed by Console on initial provisioning and every plan change (Phase 4). Entitlements are
   * PLAN-level, not tenant-level (see `FeatureEntitlement`/`Plan` in prisma/auth/schema.prisma) —
   * updating "Basic" here updates every tenant currently on Basic in one write. `FeatureEntitlement
   * .key` is a free string by design (no FK to `Permission`), so this never needs to know about
   * RMS's own seeded permission keys ahead of time.
   */
  async updateEntitlements(tenantId: string, input: UpdateEntitlementsInput): Promise<void> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new ApiException(404, 'TENANT_NOT_FOUND', `No tenant with id ${tenantId}.`);

    const plan = await this.prisma.plan.upsert({
      where: { slug: input.planSlug },
      update: { name: input.planName },
      create: { slug: input.planSlug, name: input.planName },
    });

    // plans/feature_entitlements are tenant-wide (no tenant_id column, no RLS) — plain client.
    await this.prisma.$transaction([
      this.prisma.featureEntitlement.deleteMany({
        where: { planId: plan.id, key: { notIn: input.featureKeys } },
      }),
      ...input.featureKeys.map((key) =>
        this.prisma.featureEntitlement.upsert({
          where: { planId_key: { planId: plan.id, key } },
          update: {},
          create: { planId: plan.id, key },
        }),
      ),
    ]);

    // subscriptions DOES have tenant_isolation RLS (unlike plans/feature_entitlements above) —
    // needs app.tenant_id set via withTenant, or the write is silently rejected by Postgres.
    await this.prisma.withTenant(tenantId, (tx) =>
      tx.subscription.upsert({
        where: { tenantId },
        update: { planId: plan.id, status: 'active' },
        create: { tenantId, planId: plan.id, status: 'active' },
      }),
    );
  }

  /** `ApiCredential` has no RLS (see schema comment) — plain client throughout, no withTenant
   *  needed here (unlike Subscription above, which does have RLS). */
  async createApiCredential(tenantId: string, input: CreateApiCredentialInput): Promise<void> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new ApiException(404, 'TENANT_NOT_FOUND', `No tenant with id ${tenantId}.`);

    await this.prisma.apiCredential.create({
      data: { tenantId, tokenHash: input.tokenHash, scopes: input.scopes, expiresAt: input.expiresAt },
    });
  }

  async updateApiCredentialStatus(tenantId: string, tokenHash: string, status: string): Promise<void> {
    const credential = await this.prisma.apiCredential.findUnique({ where: { tokenHash } });
    if (!credential || credential.tenantId !== tenantId) {
      throw new ApiException(404, 'CREDENTIAL_NOT_FOUND', 'No matching API credential for this tenant.');
    }
    await this.prisma.apiCredential.update({ where: { tokenHash }, data: { status } });
  }
}
