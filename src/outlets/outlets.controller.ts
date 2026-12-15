/// <reference types="multer" />
import { Body, Controller, Delete, Get, Param, Post, Patch, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { assertImage } from '../account/account.controller.js';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { OutletsService } from './outlets.service.js';

const STRING_FIELDS = [
  'name',
  'address',
  'city',
  'state',
  'pincode',
  'phone',
  'timezone',
  'currency',
  'gstin',
  'fssaiNumber',
  'businessHours',
  'legalBusinessName',
  'businessEmail',
  'website',
  'pan',
  'businessType',
  'businessLogoUrl',
] as const;

function pickOutletFields(body: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  for (const key of STRING_FIELDS) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'string') throw new ApiException(400, 'INVALID_INPUT', `${key} must be a string.`);
      fields[key] = body[key] as string;
    }
  }
  return fields;
}

@Controller()
@UseGuards(CombinedAuthGuard)
export class OutletsController {
  constructor(private readonly outlets: OutletsService) {}

  /** The restaurant brand (Tenant) — its display name is shared by every outlet. */
  @Get('tenants/current')
  getTenant(@CurrentUser() user: SessionUser) {
    return this.outlets.getTenant(user.tenantId);
  }

  @Patch('tenants/current')
  updateTenant(@CurrentUser() user: SessionUser, @Body() body: { businessName?: unknown }) {
    if (typeof body?.businessName !== 'string' || !body.businessName.trim()) {
      throw new ApiException(400, 'INVALID_INPUT', 'Business name is required.');
    }
    return this.outlets.updateTenant(user.tenantId, user.id, body.businessName.trim().slice(0, 120));
  }

  @Get('outlets')
  listOutlets(@CurrentUser() user: SessionUser) {
    return this.outlets.listOutlets(user.tenantId);
  }

  @Get('outlets/:id')
  getOutlet(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.outlets.getOutlet(user.tenantId, id);
  }

  @Post('outlets')
  createOutlet(@CurrentUser() user: SessionUser, @Body() body: Record<string, unknown>) {
    if (typeof body?.name !== 'string' || !body.name.trim()) {
      throw new ApiException(400, 'INVALID_INPUT', 'name is required.');
    }
    return this.outlets.createOutlet(user.tenantId, user.id, pickOutletFields(body));
  }

  @Patch('outlets/:id')
  updateOutlet(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.outlets.updateOutlet(user.tenantId, id, user.id, pickOutletFields(body));
  }

  @Post('outlets/:id/set-default')
  setDefaultOutlet(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.outlets.setDefaultOutlet(user.tenantId, id, user.id);
  }

  @Post('outlets/:id/deactivate')
  deactivateOutlet(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.outlets.deactivateOutlet(user.tenantId, id, user.id);
  }

  @Post('outlets/:id/reactivate')
  reactivateOutlet(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.outlets.reactivateOutlet(user.tenantId, id, user.id);
  }

  @Post('outlets/:id/logo')
  @UseInterceptors(FileInterceptor('file'))
  uploadLogo(@CurrentUser() user: SessionUser, @Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    assertImage(file);
    return this.outlets.setLogo(user.tenantId, id, user.id, file.buffer);
  }

  @Delete('outlets/:id/logo')
  removeLogo(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.outlets.setLogo(user.tenantId, id, user.id, null);
  }

  @Post('outlets/:id/theme')
  selectTheme(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: { themeId?: unknown }) {
    if (typeof body?.themeId !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'themeId is required.');
    return this.outlets.selectTheme(user.tenantId, id, body.themeId);
  }

  @Post('outlets/:id/storefront')
  provisionStorefront(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: { slug?: unknown; themeId?: unknown }) {
    if (typeof body?.slug !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'slug is required.');
    if (body.themeId !== undefined && typeof body.themeId !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'themeId must be a string.');
    return this.outlets.provisionStorefront(user.tenantId, id, user.id, { slug: body.slug, themeId: body.themeId });
  }
}
