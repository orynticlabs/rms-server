import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { CategoriesService } from './categories.service.js';
import { ModifierGroupsService } from './modifier-groups.service.js';
import { ProductsService } from './products.service.js';

const MANAGE = 'catalog:manage';

@Controller()
@UseGuards(CombinedAuthGuard)
export class CatalogController {
  constructor(
    private readonly categories: CategoriesService,
    private readonly products: ProductsService,
    private readonly modifierGroups: ModifierGroupsService,
    private readonly permissions: PermissionsService,
  ) {}

  private assertManage(user: SessionUser) {
    return this.permissions.assertAnyOutletPermission(user.id, user.tenantId, MANAGE);
  }

  // --- Categories ----------------------------------------------------------------------------

  @Get('tenants/current/categories')
  listCategories(@CurrentUser() user: SessionUser) {
    return this.categories.listCategories(user.tenantId);
  }

  @Post('categories')
  async createCategory(@CurrentUser() user: SessionUser, @Body() body: { name?: unknown; sortOrder?: unknown }) {
    await this.assertManage(user);
    return this.categories.createCategory(user.tenantId, {
      name: typeof body?.name === 'string' ? body.name : '',
      sortOrder: typeof body?.sortOrder === 'number' ? body.sortOrder : undefined,
    });
  }

  @Patch('categories/:id')
  async updateCategory(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() body: { name?: unknown; sortOrder?: unknown; isActive?: unknown },
  ) {
    await this.assertManage(user);
    return this.categories.updateCategory(user.tenantId, id, {
      ...(typeof body?.name === 'string' ? { name: body.name } : {}),
      ...(typeof body?.sortOrder === 'number' ? { sortOrder: body.sortOrder } : {}),
      ...(typeof body?.isActive === 'boolean' ? { isActive: body.isActive } : {}),
    });
  }

  @Get('categories/:id/products')
  listProductsInCategory(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.categories.listProducts(user.tenantId, id);
  }

  // --- Products --------------------------------------------------------------------------------

  @Get('products/:id')
  getProduct(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.products.getProduct(user.tenantId, id);
  }

  @Post('products')
  async createProduct(@CurrentUser() user: SessionUser, @Body() body: Record<string, unknown>) {
    await this.assertManage(user);
    if (typeof body?.name !== 'string') throw new ApiException(400, 'INVALID_NAME', 'Product name is required.');
    return this.products.createProduct(user.tenantId, body as never);
  }

  @Patch('products/:id')
  async updateProduct(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertManage(user);
    return this.products.updateProduct(user.tenantId, id, body as never);
  }

  @Delete('products/:id')
  async deleteProduct(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    await this.assertManage(user);
    await this.products.deleteProduct(user.tenantId, id);
    return undefined;
  }

  @Post('products/:id/variants')
  async addVariant(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: { label?: unknown; price?: unknown; sortOrder?: unknown }) {
    await this.assertManage(user);
    if (typeof body?.label !== 'string' || typeof body?.price !== 'number') {
      throw new ApiException(400, 'INVALID_INPUT', 'label and price are required.');
    }
    return this.products.addVariant(user.tenantId, id, {
      label: body.label,
      price: body.price,
      sortOrder: typeof body?.sortOrder === 'number' ? body.sortOrder : undefined,
    });
  }

  @Patch('variants/:id')
  async updateVariant(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertManage(user);
    return this.products.updateVariant(user.tenantId, id, body as never);
  }

  @Delete('variants/:id')
  async deleteVariant(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    await this.assertManage(user);
    await this.products.deleteVariant(user.tenantId, id);
    return undefined;
  }

  @Post('products/:id/modifier-groups')
  async attachModifierGroup(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: { groupId?: unknown }) {
    await this.assertManage(user);
    if (typeof body?.groupId !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'groupId is required.');
    return this.products.attachModifierGroup(user.tenantId, id, body.groupId);
  }

  @Delete('products/:id/modifier-groups/:groupId')
  async detachModifierGroup(@CurrentUser() user: SessionUser, @Param('id') id: string, @Param('groupId') groupId: string) {
    await this.assertManage(user);
    await this.products.detachModifierGroup(user.tenantId, id, groupId);
    return undefined;
  }

  // --- Modifier groups -------------------------------------------------------------------------

  @Get('modifier-groups')
  listModifierGroups(@CurrentUser() user: SessionUser) {
    return this.modifierGroups.listGroups(user.tenantId);
  }

  @Post('modifier-groups')
  async createModifierGroup(@CurrentUser() user: SessionUser, @Body() body: Record<string, unknown>) {
    await this.assertManage(user);
    if (typeof body?.name !== 'string') throw new ApiException(400, 'INVALID_NAME', 'Modifier group name is required.');
    return this.modifierGroups.createGroup(user.tenantId, body as never);
  }

  @Patch('modifier-groups/:id')
  async updateModifierGroup(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertManage(user);
    return this.modifierGroups.updateGroup(user.tenantId, id, body as never);
  }

  @Post('modifier-groups/:id/modifiers')
  async addModifier(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: { name?: unknown; priceDelta?: unknown }) {
    await this.assertManage(user);
    if (typeof body?.name !== 'string') throw new ApiException(400, 'INVALID_NAME', 'Modifier name is required.');
    return this.modifierGroups.addModifier(user.tenantId, id, {
      name: body.name,
      priceDelta: typeof body?.priceDelta === 'number' ? body.priceDelta : undefined,
    });
  }

  @Patch('modifiers/:id')
  async updateModifier(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.assertManage(user);
    return this.modifierGroups.updateModifier(user.tenantId, id, body as never);
  }

  @Delete('modifiers/:id')
  async deleteModifier(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    await this.assertManage(user);
    await this.modifierGroups.deleteModifier(user.tenantId, id);
    return undefined;
  }
}
