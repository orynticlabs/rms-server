import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { InventoryService } from './inventory.service.js';

@Controller()
@UseGuards(CombinedAuthGuard)
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('outlets/:outletId/ingredient-categories')
  listCategories(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.inventory.listCategories(user.tenantId, outletId);
  }

  @Post('outlets/:outletId/ingredient-categories')
  createCategory(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: Record<string, unknown>) {
    if (typeof body?.name !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'name is required.');
    return this.inventory.createCategory(user.tenantId, outletId, body as unknown as Parameters<InventoryService['createCategory']>[2]);
  }

  @Get('outlets/:outletId/ingredients')
  listIngredients(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.inventory.listIngredients(user.tenantId, outletId);
  }

  @Post('outlets/:outletId/ingredients')
  createIngredient(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: Record<string, unknown>) {
    if (typeof body?.name !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'name is required.');
    return this.inventory.createIngredient(user.tenantId, outletId, body as unknown as Parameters<InventoryService['createIngredient']>[2]);
  }

  @Patch('outlets/:outletId/ingredients/:ingredientId')
  updateIngredient(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('ingredientId') ingredientId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.inventory.updateIngredient(user.tenantId, outletId, ingredientId, body as unknown as Parameters<InventoryService['updateIngredient']>[3]);
  }

  @Post('outlets/:outletId/ingredients/:ingredientId/adjust')
  adjustStock(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('ingredientId') ingredientId: string,
    @Body() body: { delta?: unknown },
  ) {
    if (typeof body?.delta !== 'number' || body.delta === 0) throw new ApiException(400, 'INVALID_INPUT', 'delta (non-zero number) is required.');
    return this.inventory.adjustStock(user.tenantId, outletId, ingredientId, body.delta);
  }

  @Get('outlets/:outletId/ingredients/:ingredientId/movements')
  listMovements(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('ingredientId') ingredientId: string) {
    return this.inventory.listMovements(user.tenantId, outletId, ingredientId);
  }

  @Get('outlets/:outletId/products/:productId/recipe')
  getRecipe(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('productId') productId: string) {
    return this.inventory.getRecipe(user.tenantId, outletId, productId);
  }

  @Post('outlets/:outletId/products/:productId/recipe')
  setRecipe(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('productId') productId: string,
    @Body() body: { lines?: unknown },
  ) {
    if (!Array.isArray(body?.lines)) throw new ApiException(400, 'INVALID_INPUT', 'lines (array) is required.');
    return this.inventory.setRecipe(user.tenantId, outletId, productId, body.lines as Parameters<InventoryService['setRecipe']>[3]);
  }
}
