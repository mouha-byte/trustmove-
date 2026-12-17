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
import { DocumentTypesService } from './document-types.service.js';
import {
  CreateDocumentTypeDto,
  DocumentTypeQueryDto,
  UpdateDocumentTypeDto,
} from './dto/catalog.dto.js';

@ApiTags('Admin - Réglages')
@ApiBearerAuth('access-token')
@Controller('admin/document-types')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
@Roles(USER_ROLES.SUPER_ADMIN)
export class DocumentTypesController {
  constructor(private service: DocumentTypesService) {}

  @Get()
  @ApiOperation({ summary: 'List document types (SUPER_ADMIN). Filters: search, active, appliesTo' })
  list(@Query() query: DocumentTypeQueryDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one document type' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a document type' })
  create(@Body() dto: CreateDocumentTypeDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a document type (activate/deactivate via active)' })
  update(@Param('id') id: string, @Body() dto: UpdateDocumentTypeDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a document type (409 when referenced by documents — deactivate instead)' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
