import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FloorsController } from './floors.controller.js';
import { FloorsService } from './floors.service.js';
import { OutletScopeService } from './outlet-scope.service.js';
import { PermissionsService } from './permissions.service.js';
import { TableSessionsController } from './table-sessions.controller.js';
import { TableSessionsService } from './table-sessions.service.js';
import { TablesController } from './tables.controller.js';
import { TablesService } from './tables.service.js';

@Module({
  imports: [AuthModule],
  controllers: [FloorsController, TablesController, TableSessionsController],
  providers: [OutletScopeService, PermissionsService, FloorsService, TablesService, TableSessionsService],
  exports: [OutletScopeService, PermissionsService, TableSessionsService, TablesService],
})
export class FloorPlanModule {}
