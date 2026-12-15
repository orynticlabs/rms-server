/// <reference types="multer" />
import { Body, Controller, HttpCode, Param, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { assertImage } from '../account/account.controller.js';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { OutletScopeService } from '../floor-plan/outlet-scope.service.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RateLimitService } from '../rate-limit/rate-limit.service.js';
import { analyzeMenuPhoto, isAiConfigured, suggestMenuIngredients, summarizeMenuDescription } from './neevcloud.js';

/** NeevCloud-backed menu authoring helpers used by the Add Item page. */
@Controller()
@UseGuards(CombinedAuthGuard)
export class AiController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly outletScope: OutletScopeService,
    private readonly rateLimit: RateLimitService,
  ) {}

  private async guard(user: SessionUser, bucket: string) {
    await this.permissions.assertAnyOutletPermission(user.id, user.tenantId, 'catalog:manage');
    if (!isAiConfigured()) {
      throw new ApiException(503, 'AI_NOT_CONFIGURED', "AI features aren't set up yet — configure NeevCloud AI (NEEV_INFERENCE_BASE_URL/NEEV_INFERENCE_MODEL/NEEV_API_KEY).");
    }
    const rate = await this.rateLimit.check(`menu_ai_${bucket}_${user.tenantId}`, 20, 10 * 60 * 1000);
    if (!rate.allowed) throw new ApiException(429, 'RATE_LIMITED', `Please wait ${rate.retryAfterSeconds ?? 60} seconds.`);
  }

  private async ingredients(user: SessionUser, outletId: string) {
    await this.outletScope.assertOutlet(user.tenantId, outletId);
    return this.prisma.withOutlet(user.tenantId, outletId, (tx) =>
      tx.ingredient.findMany({ select: { id: true, name: true, unit: true }, orderBy: { name: 'asc' } }),
    );
  }

  @Post('ai/menu/describe')
  @HttpCode(200)
  async describe(@CurrentUser() user: SessionUser, @Body() body: { name?: unknown; notes?: unknown }) {
    await this.guard(user, 'describe');
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 1000) : '';
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Add the dish name first.');
    return { description: await wrap(() => summarizeMenuDescription(name, notes)) };
  }

  @Post('outlets/:outletId/ai/menu/ingredients')
  @HttpCode(200)
  async suggestIngredients(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: { name?: unknown; description?: unknown }) {
    await this.guard(user, 'ingredients');
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const description = typeof body?.description === 'string' ? body.description.trim().slice(0, 2000) : '';
    if (!name) throw new ApiException(400, 'INVALID_NAME', 'Add the dish name first.');
    const available = await this.ingredients(user, outletId);
    if (!available.length) return { ingredients: [] };
    return { ingredients: await wrap(() => suggestMenuIngredients(name, description.replace(/<[^>]+>/g, ' '), available)) };
  }

  @Post('outlets/:outletId/ai/menu/analyze-photo')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file'))
  async analyzePhoto(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @UploadedFile() file: Express.Multer.File) {
    await this.guard(user, 'analyze');
    assertImage(file);
    const available = await this.ingredients(user, outletId);
    return wrap(() => analyzeMenuPhoto(file.buffer.toString('base64'), file.mimetype, available));
  }
}

async function wrap<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw new ApiException(502, 'AI_ERROR', err instanceof Error ? err.message : 'AI request failed.');
  }
}
