import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { GetUser } from '../../common/decorators/get-user.decorator.js';
import { DashboardService } from './dashboard.service.js';

@ApiTags('Dashboard')
@Controller('dashboard/client')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
export class DashboardController {
  constructor(private dashboard: DashboardService) {}

  @Get()
  @ApiOperation({ summary: 'Get client dashboard statistics' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Dashboard stats' })
  async getDashboard(@GetUser() user: any) {
    return this.dashboard.getClientDashboard(user.id);
  }
}
