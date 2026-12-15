import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma-business/index.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';

export interface IngredientCategoryInput {
  name: string;
  sortOrder?: number;
}

export interface IngredientInput {
  name: string;
  unit?: string;
  stockQuantity?: number;
  minStockQuantity?: number;
  categoryId?: string | null;
}

export interface RecipeLineInput {
  ingredientId: string;
  quantity: number;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
  ) {}

  async listCategories(tenantId: string, outletId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.ingredientCategory.findMany({ where: { outletId }, orderBy: { sortOrder: 'asc' } }),
    );
  }

  async createCategory(tenantId: string, outletId: string, input: IngredientCategoryInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Category name is required.');
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.ingredientCategory.create({ data: { outletId, name, sortOrder: input.sortOrder ?? 0 } }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_CATEGORY', 'A category with this name already exists.');
      throw err;
    }
  }

  async listIngredients(tenantId: string, outletId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.ingredient.findMany({ where: { outletId }, orderBy: { name: 'asc' }, include: { category: { select: { id: true, name: true } } } }),
    );
  }

  async createIngredient(tenantId: string, outletId: string, input: IngredientInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const name = input.name.trim();
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Ingredient name is required.');
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.ingredient.create({
          data: {
            outletId,
            name,
            unit: input.unit?.trim() || 'pcs',
            stockQuantity: input.stockQuantity ?? 0,
            minStockQuantity: input.minStockQuantity ?? 0,
            categoryId: input.categoryId ?? null,
          },
          include: { category: { select: { id: true, name: true } } },
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_INGREDIENT', 'An ingredient with this name already exists.');
      throw err;
    }
  }

  async updateIngredient(tenantId: string, outletId: string, ingredientId: string, input: Partial<IngredientInput>) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    try {
      return await this.prisma.withOutlet(tenantId, outletId, (tx) =>
        tx.ingredient.update({
          where: { id: ingredientId },
          data: {
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.unit !== undefined ? { unit: input.unit.trim() || 'pcs' } : {}),
            ...(input.stockQuantity !== undefined ? { stockQuantity: input.stockQuantity } : {}),
            ...(input.minStockQuantity !== undefined ? { minStockQuantity: input.minStockQuantity } : {}),
            ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          },
          include: { category: { select: { id: true, name: true } } },
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiException(409, 'DUPLICATE_INGREDIENT', 'An ingredient with this name already exists.');
      throw err;
    }
  }

  /** Manual stock adjustment (restock delivery, wastage correction, stocktake) — the only path
   * that writes a `manual` reason into the ledger; `order`/`cancellation` are only ever written
   * internally by deductForOrder/restockForOrder below, in the same transaction as the order. */
  async adjustStock(tenantId: string, outletId: string, ingredientId: string, delta: number) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const ingredient = await tx.ingredient.findFirst({ where: { id: ingredientId, outletId } });
      if (!ingredient) throw new ApiException(404, 'INGREDIENT_NOT_FOUND', 'Ingredient not found.');
      const updated = await tx.ingredient.update({
        where: { id: ingredientId },
        data: { stockQuantity: { increment: delta } },
        include: { category: { select: { id: true, name: true } } },
      });
      await tx.stockMovement.create({ data: { outletId, ingredientId, quantity: delta, reason: 'manual' } });
      return updated;
    });
  }

  async getRecipe(tenantId: string, outletId: string, productId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.productIngredient.findMany({ where: { outletId, productId }, include: { ingredient: true } }),
    );
  }

  /** Replaces the whole recipe for a product in one call — simpler for a form that edits a list
   * of lines at once than add/remove endpoints per line, same shape as the old frontend's recipe
   * editor (orycms's menu_item_ingredients upsert-the-whole-set pattern). */
  async setRecipe(tenantId: string, outletId: string, productId: string, lines: RecipeLineInput[]) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      await tx.productIngredient.deleteMany({ where: { outletId, productId } });
      if (lines.length === 0) return [];
      await tx.productIngredient.createMany({
        data: lines.map((l) => ({ outletId, productId, ingredientId: l.ingredientId, quantity: l.quantity })),
      });
      return tx.productIngredient.findMany({ where: { outletId, productId }, include: { ingredient: true } });
    });
  }

  async listMovements(tenantId: string, outletId: string, ingredientId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.stockMovement.findMany({ where: { outletId, ingredientId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    );
  }

  /** Called from OrdersService#createOrder, in the SAME transaction as placing the order, so a
   * failed deduction rolls the whole order back too — ported from the old frontend's
   * deductStockWith. Silently a no-op for products with no recipe (most won't have one yet). */
  async deductForOrder(tx: Prisma.TransactionClient, outletId: string, orderId: string, lines: { productId: string; quantity: number }[]) {
    const productIds = lines.map((l) => l.productId);
    if (productIds.length === 0) return;

    const recipeLines = await tx.productIngredient.findMany({ where: { outletId, productId: { in: productIds } } });
    if (recipeLines.length === 0) return;

    const orderQtyByProduct = new Map(lines.map((l) => [l.productId, l.quantity]));
    const totalByIngredient = new Map<string, number>();
    for (const r of recipeLines) {
      const orderQty = orderQtyByProduct.get(r.productId) ?? 0;
      totalByIngredient.set(r.ingredientId, (totalByIngredient.get(r.ingredientId) ?? 0) + Number(r.quantity) * orderQty);
    }

    for (const [ingredientId, amount] of totalByIngredient) {
      if (amount <= 0) continue;
      await tx.ingredient.update({ where: { id: ingredientId }, data: { stockQuantity: { decrement: amount } } });
      await tx.stockMovement.create({ data: { outletId, ingredientId, orderId, quantity: -amount, reason: 'order' } });
    }
  }

  /** Called from OrdersService#updateStatus when status moves to 'cancelled' — reverses exactly
   * what deductForOrder took for this order, read from the ledger (not re-derived from the
   * current recipe, which may have since changed) — ported from the old frontend's restockWith.
   * No-op if nothing was ever deducted, or this order was already restocked once. */
  async restockForOrder(tx: Prisma.TransactionClient, outletId: string, orderId: string) {
    const already = await tx.stockMovement.findFirst({ where: { outletId, orderId, reason: 'cancellation' } });
    if (already) return;

    const movements = await tx.stockMovement.findMany({ where: { outletId, orderId, reason: 'order' } });
    if (movements.length === 0) return;

    for (const m of movements) {
      // quantity is already negative (it was a deduction), so subtracting it adds the stock back.
      await tx.ingredient.update({ where: { id: m.ingredientId }, data: { stockQuantity: { increment: -Number(m.quantity) } } });
      await tx.stockMovement.create({ data: { outletId, ingredientId: m.ingredientId, orderId, quantity: -Number(m.quantity), reason: 'cancellation' } });
    }
  }
}
