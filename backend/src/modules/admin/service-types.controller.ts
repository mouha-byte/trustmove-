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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { USER_ROLES } from '../../common/auth/roles.js';
import { ServiceTypesService } from './service-types.service.js';
import {
  CreateServiceTypeDto,
  ServiceTypeQueryDto,
  UpdateServiceTypeDto,
} from './dto/catalog.dto.js';

@ApiTags('Admin - Réglages')
@ApiBearerAuth('access-token')
@Controller('admin/service-types')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
@Roles(USER_ROLES.SUPER_ADMIN)
export class ServiceTypesController {
  constructor(private service: ServiceTypesService) {}

  @Get()
  @ApiOperation({ summary: 'List service types (SUPER_ADMIN)' })
  list(@Query() query: ServiceTypeQueryDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one service type' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a service type' })
  create(@Body() dto: CreateServiceTypeDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a service type (activate/deactivate via active)' })
  update(@Param('id') id: string, @Body() dto: UpdateServiceTypeDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a service type (409 when referenced — deactivate instead)' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
