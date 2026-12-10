import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { CategoriesService } from '../catalog/categories.service.js';
import { OrdersService, type CreateOrderInput } from '../orders/orders.service.js';
import { ApiCredentialGuard, type ApiCredentialRequest } from '../auth/api-credential.guard.js';

interface CreateFrontstoreOrderBody extends Partial<CreateOrderInput> {
  outletId?: unknown;
}

function requireScope(request: ApiCredentialRequest, scope: string): void {
  if (!request.apiCredential.scopes.includes(scope)) {
    throw new ApiException(403, 'SCOPE_RESTRICTED', `This API key does not have the "${scope}" scope.`);
  }
}

/**
 * A small, dedicated, customer-facing API surface for a tenant's custom Frontstore (see
 * architecture doc §9) — never the staff-facing API (CatalogController/OrdersController), which
 * stays guarded by SessionGuard/JwtAuthGuard. Guarded by ApiCredentialGuard instead.
 */
@Controller('frontstore')
@UseGuards(ApiCredentialGuard)
export class FrontstoreController {
  constructor(
    private readonly categories: CategoriesService,
    private readonly orders: OrdersService,
  ) {}

  @Get('menu')
  async getMenu(@Req() request: ApiCredentialRequest) {
    requireScope(request, 'frontstore:menu:read');
    const { tenantId } = request.apiCredential;

    const categories = await this.categories.listCategories(tenantId);
    const menu = await Promise.all(
      categories.map(async (category) => ({
        ...category,
        products: await this.categories.listProducts(tenantId, category.id),
      })),
    );
    return { categories: menu };
  }

  @Post('orders')
  async createOrder(@Req() request: ApiCredentialRequest, @Body() body: CreateFrontstoreOrderBody) {
    requireScope(request, 'frontstore:orders:create');
    const { tenantId } = request.apiCredential;

    const outletId = typeof body?.outletId === 'string' ? body.outletId : '';
    if (!outletId) throw new ApiException(400, 'INVALID_OUTLET', 'outletId is required.');
    if (!body.items?.length) throw new ApiException(400, 'NO_ITEMS', 'At least one item is required.');

    return this.orders.createOrder(tenantId, outletId, null, {
      orderType: body.orderType,
      tableId: body.tableId,
      tableSessionId: body.tableSessionId,
      customerName: body.customerName,
      customerPhone: body.customerPhone,
      notes: body.notes,
      items: body.items,
    });
  }
}
