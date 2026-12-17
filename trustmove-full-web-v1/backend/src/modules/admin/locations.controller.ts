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
import { LocationsService } from './locations.service.js';
import {
  CreateLocationDto,
  LocationQueryDto,
  UpdateLocationDto,
} from './dto/catalog.dto.js';

@ApiTags('Admin - Réglages')
@ApiBearerAuth('access-token')
@Controller('admin/locations')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
@Roles(USER_ROLES.SUPER_ADMIN)
export class LocationsController {
  constructor(private service: LocationsService) {}

  @Get()
  @ApiOperation({ summary: 'List locations (SUPER_ADMIN). Filters: search, active, regionId, page, pageSize' })
  list(@Query() query: LocationQueryDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one location' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a location (regionId must reference an existing region)' })
  create(@Body() dto: CreateLocationDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a location (activate/deactivate via active)' })
  update(@Param('id') id: string, @Body() dto: UpdateLocationDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a location (409 when referenced — deactivate instead)' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
