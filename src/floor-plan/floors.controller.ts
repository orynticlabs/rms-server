import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CombinedAuthGuard } from '../auth/combined-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/session.service.js';
import { FloorsService } from './floors.service.js';

@Controller()
@UseGuards(CombinedAuthGuard)
export class FloorsController {
  constructor(private readonly floors: FloorsService) {}

  @Get('outlets/:outletId/floors')
  listFloors(@CurrentUser() user: SessionUser, @Param('outletId') outletId: string) {
    return this.floors.listFloors(user.tenantId, outletId);
  }

  @Post('outlets/:outletId/floors')
  createFloor(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Body() body: { name?: unknown; sortOrder?: unknown },
  ) {
    return this.floors.createFloor(user.tenantId, outletId, {
      name: typeof body?.name === 'string' ? body.name : '',
      sortOrder: typeof body?.sortOrder === 'number' ? body.sortOrder : undefined,
    });
  }

  @Patch('outlets/:outletId/floors/:floorId')
  updateFloor(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('floorId') floorId: string,
    @Body() body: { name?: unknown; sortOrder?: unknown; isActive?: unknown },
  ) {
    return this.floors.updateFloor(user.tenantId, outletId, floorId, {
      ...(typeof body?.name === 'string' ? { name: body.name } : {}),
      ...(typeof body?.sortOrder === 'number' ? { sortOrder: body.sortOrder } : {}),
      ...(typeof body?.isActive === 'boolean' ? { isActive: body.isActive } : {}),
    });
  }

  @Get('outlets/:outletId/floors/:floorId/areas')
  listAreas(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('floorId') floorId: string,
  ) {
    return this.floors.listAreas(user.tenantId, outletId, floorId);
  }

  @Post('outlets/:outletId/floors/:floorId/areas')
  createArea(
    @CurrentUser() user: SessionUser,
    @Param('outletId') outletId: string,
    @Param('floorId') floorId: string,
    @Body() body: { name?: unknown; sortOrder?: unknown },
  ) {
    return this.floors.createArea(user.tenantId, outletId, floorId, {
      name: typeof body?.name === 'string' ? body.name : '',
      sortOrder: typeof body?.sortOrder === 'number' ? body.sortOrder : undefined,
    });
  }
}
