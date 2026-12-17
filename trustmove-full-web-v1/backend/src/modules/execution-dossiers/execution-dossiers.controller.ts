import {
  Controller,
  Post,
  Get,
  Patch,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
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
import { ExecutionDossiersService } from './execution-dossiers.service.js';
import { UpdateDossierStageDto } from './dto/dossier.dto.js';

@ApiTags('Execution Dossiers')
@Controller('execution-dossiers')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
export class ExecutionDossiersController {
  constructor(private dossiers: ExecutionDossiersService) {}

  @Post('from-offer/:offerId')
  @Permissions('offers:select:own')
  @ApiOperation({ summary: 'Create execution dossier from accepted offer' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 201, description: 'Dossier created' })
  async createFromOffer(
    @Param('offerId') offerId: string,
    @GetUser() user: any,
  ) {
    return this.dossiers.createFromOffer(offerId, user);
  }

  @Get(':id')
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
  )
  @ApiOperation({ summary: 'Get dossier by ID' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Dossier details' })
  async findOne(@Param('id') id: string, @GetUser() user: any) {
    return this.dossiers.findOne(
      id,
      user.id,
      user.role,
      user.preferredLanguage,
    );
  }

  @Get('transit/:transitId')
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
  )
  @ApiOperation({ summary: 'Get dossier by transit ID' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Dossier details' })
  async findByTransit(
    @Param('transitId') transitId: string,
    @GetUser() user: any,
  ) {
    return this.dossiers.findByTransit(
      transitId,
      user.id,
      user.role,
      user.preferredLanguage,
    );
  }

  @Patch(':dossierId/stages/:stageNumber/start')
  @Permissions('transits:monitor', 'offers:manage:own')
  @ApiOperation({ summary: 'Start a stage' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Stage started' })
  async startStage(
    @Param('dossierId') dossierId: string,
    @Param('stageNumber') stageNumber: string,
    @Body() dto: UpdateDossierStageDto,
    @GetUser() user: any,
  ) {
    return this.dossiers.updateStage(
      dossierId,
      parseInt(stageNumber, 10),
      dto,
      user.id,
      user.role,
      user.preferredLanguage,
    );
  }

  @Patch(':dossierId/stages/:stageNumber/complete')
  @Permissions('transits:monitor', 'offers:manage:own')
  @ApiOperation({ summary: 'Complete a stage' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Stage completed' })
  async completeStage(
    @Param('dossierId') dossierId: string,
    @Param('stageNumber') stageNumber: string,
    @Body() dto: UpdateDossierStageDto,
    @GetUser() user: any,
  ) {
    return this.dossiers.completeStage(
      dossierId,
      parseInt(stageNumber, 10),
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
  @ApiOperation({ summary: 'Get stage history' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Stage history' })
  async getHistory(
    @Param('dossierId') dossierId: string,
    @GetUser() user: any,
  ) {
    return this.dossiers.getHistory(dossierId, user.id, user.role);
  }

  @Patch(':id/close')
  @Permissions('transits:monitor', 'offers:manage:own')
  @ApiOperation({ summary: 'Close dossier' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Dossier closed' })
  async close(@Param('id') id: string, @GetUser() user: any) {
    return this.dossiers.closeDossier(id, user.id, user.role);
  }
}
