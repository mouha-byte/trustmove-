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
import { FormFieldsService } from './form-fields.service.js';
import {
  CreateFormFieldDto,
  FormFieldQueryDto,
  UpdateFormFieldDto,
} from './dto/catalog.dto.js';

@ApiTags('Admin - Réglages')
@ApiBearerAuth('access-token')
@Controller('admin/form-fields')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
@Roles(USER_ROLES.SUPER_ADMIN)
export class FormFieldsController {
  constructor(private service: FormFieldsService) {}

  @Get()
  @ApiOperation({
    summary:
      'List form field definitions (display config only — backend DTOs remain authoritative). ' +
      'Filters: search, formCode, fieldType, isRequired, isActive, page, pageSize',
  })
  list(@Query() query: FormFieldQueryDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one form field definition (UUID)' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a form field definition' })
  create(@Body() dto: CreateFormFieldDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a form field definition' })
  update(@Param('id') id: string, @Body() dto: UpdateFormFieldDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a form field definition' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
