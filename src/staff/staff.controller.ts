import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { ApiException } from '../common/envelope/api.exception.js';
import { PermissionsService } from '../floor-plan/permissions.service.js';
import { StaffService } from './staff.service.js';

@Controller()
@UseGuards(CombinedAuthGuard)
export class StaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly permissions: PermissionsService,
  ) {}

  @Get('outlets/:outletId/staff')
  listStaff(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.staff.listStaff(user.tenantId, outletId);
  }

  @Get('roles')
  listRoles(@CurrentUser() user: SessionUser) {
    return this.staff.listRoles(user.tenantId);
  }

  @Post('outlets/:outletId/staff')
  async inviteStaff(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Body() body: Record<string, unknown>) {
    await this.permissions.assertOutletPermission(user.id, user.tenantId, outletId, 'staff:manage');
    if (typeof body?.name !== 'string' || typeof body?.email !== 'string' || typeof body?.password !== 'string' || typeof body?.roleId !== 'string') {
      throw new ApiException(400, 'INVALID_INPUT', 'name, email, password, and roleId are required.');
    }
    return this.staff.inviteStaff(user.tenantId, outletId, body as unknown as Parameters<StaffService['inviteStaff']>[2]);
  }

  @Patch('outlets/:outletId/staff/:userId')
  async updateStaffRole(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('userId') userId: string,
    @Body() body: { roleId?: unknown },
  ) {
    await this.permissions.assertOutletPermission(user.id, user.tenantId, outletId, 'staff:manage');
    if (typeof body?.roleId !== 'string') throw new ApiException(400, 'INVALID_INPUT', 'roleId is required.');
    return this.staff.updateStaffRole(user.tenantId, outletId, userId, body.roleId);
  }

  @Delete('outlets/:outletId/staff/:userId')
  async removeStaff(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string, @Param('userId') userId: string) {
    await this.permissions.assertOutletPermission(user.id, user.tenantId, outletId, 'staff:manage');
    await this.staff.removeStaff(user.tenantId, outletId, userId);
    return undefined;
  }
}
