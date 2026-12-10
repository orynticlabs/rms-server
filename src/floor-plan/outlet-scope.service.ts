import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';

/**
 * `withOutlet()` enforces isolation on rows once inside the transaction, but never validates
 * that the caller's chosen outletId actually belongs to their tenant in the first place — a
 * request for someone else's outletId would just see zero rows (safe, but a confusing 200 with
 * an empty list instead of a clear 404). Every floor-plan route calls this first so mismatched
 * tenant/outlet pairs fail loudly and early.
 */
@Injectable()
export class OutletScopeService {
  constructor(private readonly prisma: AuthPrismaService) {}

  async assertOutlet(tenantId: string, outletId: string) {
    const outlet = await this.prisma.withTenant(tenantId, (tx) =>
      tx.outlet.findFirst({ where: { id: outletId, tenantId } }),
    );
    if (!outlet) throw new ApiException(404, 'OUTLET_NOT_FOUND', 'Outlet not found.');
    return outlet;
  }
}
