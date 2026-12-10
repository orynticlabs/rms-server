import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma-business/index.js';

export interface TaxRuleInput {
  name: string;
  cgstRatePercent: number;
  sgstRatePercent: number;
  isDefault?: boolean;
}

export interface ServiceChargeRuleInput {
  name: string;
  ratePercent: number;
  isDefault?: boolean;
}

/** Tenant-wide config (like the catalog) — a Bill snapshots whichever rule is `isDefault` at
 * creation time. At most one default each, enforced here (not a DB constraint — a simple
 * application-level invariant, same effort level as the rest of this module's config). */
@Injectable()
export class BillingRulesService {
  constructor(private readonly prisma: PrismaService) {}

  listTaxRules(tenantId: string) {
    return this.prisma.withTenant(tenantId, (tx) => tx.taxRule.findMany({ orderBy: { createdAt: 'asc' } }));
  }

  async createTaxRule(tenantId: string, input: TaxRuleInput) {
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Tax rule name is required.');
    const isDefault = input.isDefault ?? false;
    return this.prisma.withTenant(tenantId, async (tx) => {
      if (isDefault) await tx.taxRule.updateMany({ where: {}, data: { isDefault: false } });
      return tx.taxRule.create({
        data: { name, cgstRatePercent: input.cgstRatePercent, sgstRatePercent: input.sgstRatePercent, isDefault },
      });
    });
  }

  listServiceChargeRules(tenantId: string) {
    return this.prisma.withTenant(tenantId, (tx) => tx.serviceChargeRule.findMany({ orderBy: { createdAt: 'asc' } }));
  }

  async createServiceChargeRule(tenantId: string, input: ServiceChargeRuleInput) {
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Service charge rule name is required.');
    const isDefault = input.isDefault ?? false;
    return this.prisma.withTenant(tenantId, async (tx) => {
      if (isDefault) await tx.serviceChargeRule.updateMany({ where: {}, data: { isDefault: false } });
      return tx.serviceChargeRule.create({ data: { name, ratePercent: input.ratePercent, isDefault } });
    });
  }

  /** The active rates to use for a NEW bill right now — zero rates if nothing is configured yet
   * (billing still works, just with no tax/service charge applied, rather than failing). */
  async getActiveRates(tenantId: string, tx: Prisma.TransactionClient) {
    const [taxRule, serviceChargeRule] = await Promise.all([
      tx.taxRule.findFirst({ where: { isDefault: true, isActive: true } }),
      tx.serviceChargeRule.findFirst({ where: { isDefault: true, isActive: true } }),
    ]);
    return {
      cgstRatePercent: Number(taxRule?.cgstRatePercent ?? 0),
      sgstRatePercent: Number(taxRule?.sgstRatePercent ?? 0),
      serviceChargeRatePercent: Number(serviceChargeRule?.ratePercent ?? 0),
    };
  }
}
