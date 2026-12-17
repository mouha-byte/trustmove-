import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiParam,
  ApiBody,
} from '@nestjs/swagger';
import { TransitsService } from './transits.service.js';
import { CreateTransitDto, UpdateTransitStepDto } from './dto/transit.dto.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { GetUser } from '../../common/decorators/get-user.decorator.js';
import { Permissions } from '../../common/decorators/permissions.decorator.js';

@ApiTags('Transits')
@ApiBearerAuth('access-token')
@Controller('transits')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
export class TransitsController {
  constructor(private transits: TransitsService) {}

  @Post()
  @Permissions('transits:create')
  @ApiOperation({ summary: 'Create a transit request' })
  @ApiBody({ type: CreateTransitDto })
  @ApiResponse({ status: 201, description: 'Transit created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  create(@Body() dto: CreateTransitDto, @GetUser() user: any) {
    return this.transits.create(dto, user.id);
  }

  @Get()
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
    'transits:read:operational',
  )
  @ApiOperation({ summary: 'List transit requests (filtered by role)' })
  @ApiResponse({ status: 200, description: 'List of transits' })
  findAll(@GetUser() user: any) {
    return this.transits.findAll(user);
  }

  @Get(':id')
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
    'transits:read:operational',
  )
  @ApiOperation({ summary: 'Get transit by ID' })
  @ApiParam({ name: 'id', description: 'Transit UUID' })
  @ApiResponse({ status: 200, description: 'Transit found' })
  @ApiResponse({ status: 404, description: 'Not found' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  findOne(@Param('id') id: string, @GetUser() user: any) {
    return this.transits.findOne(id, user);
  }

  @Get(':id/eligible-providers')
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
    'transits:read:operational',
  )
  @ApiOperation({ summary: 'Get eligible providers for a transit' })
  @ApiParam({ name: 'id', description: 'Transit UUID' })
  @ApiResponse({ status: 200, description: 'List of eligible providers' })
  async getEligibleProviders(@Param('id') id: string, @GetUser() user: any) {
    return this.transits.getEligibleProviders(id, user);
  }

  @Patch(':id/step')
  @Permissions('transits:monitor')
  @ApiOperation({ summary: 'Advance transit to next step (11-step workflow)' })
  @ApiParam({ name: 'id', description: 'Transit UUID' })
  @ApiBody({ type: UpdateTransitStepDto })
  @ApiResponse({ status: 200, description: 'Step updated' })
  @ApiResponse({ status: 400, description: 'Invalid step transition' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  updateStep(
    @Param('id') id: string,
    @Body() dto: UpdateTransitStepDto,
    @GetUser() user: any,
  ) {
    return this.transits.updateStep(id, dto, user);
  }

  @Delete(':id')
  @Permissions('transits:read:own')
  @ApiOperation({ summary: 'Soft delete transit (owner only)' })
  @ApiParam({ name: 'id', description: 'Transit UUID' })
  @ApiResponse({ status: 200, description: 'Transit deactivated' })
  @ApiResponse({ status: 404, description: 'Not found' })
  remove(@Param('id') id: string, @GetUser() user: any) {
    return this.transits.remove(id, user);
  }
}
