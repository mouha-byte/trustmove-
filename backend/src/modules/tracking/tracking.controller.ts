import { Controller, Get, Patch, Param, Body, UseGuards } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { Permissions } from '../../common/decorators/permissions.decorator.js';
import { GetUser } from '../../common/decorators/get-user.decorator.js';
import { ExecutionDossiersService } from '../execution-dossiers/execution-dossiers.service.js';
import { UpdateDossierStageDto } from '../execution-dossiers/dto/dossier.dto.js';

@ApiTags('Tracking')
@Controller('tracking')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
export class TrackingController {
  constructor(private dossiers: ExecutionDossiersService) {}

  @Get(':dossierId')
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
  )
  @ApiOperation({ summary: 'Get tracking dossier' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Dossier with stages' })
  async getDossier(
    @Param('dossierId') dossierId: string,
    @GetUser() user: any,
  ) {
    return this.dossiers.findOne(
      dossierId,
      user.id,
      user.role,
      user.preferredLanguage,
    );
  }

  @Get(':dossierId/stages')
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
  )
  @ApiOperation({ summary: 'Get all stages for a dossier' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Stage list' })
  async getStages(@Param('dossierId') dossierId: string, @GetUser() user: any) {
    const dossier = await this.dossiers.findOne(
      dossierId,
      user.id,
      user.role,
      user.preferredLanguage,
    );
    return dossier.stages;
  }

  @Patch(':dossierId/stages/:stageId')
  @Permissions('transits:monitor', 'offers:manage:own')
  @ApiOperation({ summary: 'Update a stage' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Stage updated' })
  async updateStage(
    @Param('dossierId') dossierId: string,
    @Param('stageId') stageId: string,
    @Body() dto: UpdateDossierStageDto,
    @GetUser() user: any,
  ) {
    // Find stage number from stageId
    const dossier = await this.dossiers.findOne(
      dossierId,
      user.id,
      user.role,
      user.preferredLanguage,
    );
    const stage = dossier.stages.find((s: any) => s.id === stageId);
    if (!stage) {
      throw new Error('Stage not found');
    }

    return this.dossiers.updateStage(
      dossierId,
      stage.stageNumber,
      dto,
      user.id,
      user.role,
      user.preferredLanguage,
    );
  }

  @Get(':dossierId/history')
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
  )
  @ApiOperation({ summary: 'Get stage change history' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'History list' })
  async getHistory(
    @Param('dossierId') dossierId: string,
    @GetUser() user: any,
  ) {
    return this.dossiers.getHistory(dossierId, user.id, user.role);
  }
}
