import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { USER_ROLES } from '../../common/auth/roles.js';
import { RegionsService } from './regions.service.js';
import {
  CatalogQueryDto,
  CreateRegionDto,
  UpdateRegionDto,
} from './dto/catalog.dto.js';

@ApiTags('Admin - Réglages')
@ApiBearerAuth('access-token')
@Controller('admin/regions')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
@Roles(USER_ROLES.SUPER_ADMIN)
export class RegionsController {
  constructor(private service: RegionsService) {}

  @Get()
  @ApiOperation({ summary: 'List regions (SUPER_ADMIN)' })
  list(@Query() query: CatalogQueryDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one region' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a region' })
  create(@Body() dto: CreateRegionDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a region (activate/deactivate via active)' })
  update(@Param('id') id: string, @Body() dto: UpdateRegionDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a region (409 when referenced — deactivate instead)' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
