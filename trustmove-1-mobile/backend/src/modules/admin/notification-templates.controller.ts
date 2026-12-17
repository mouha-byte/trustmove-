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
import { NotificationTemplatesService } from './notification-templates.service.js';
import {
  CreateNotificationTemplateDto,
  NotificationTemplateQueryDto,
  UpdateNotificationTemplateDto,
} from './dto/catalog.dto.js';

@ApiTags('Admin - Réglages')
@ApiBearerAuth('access-token')
@Controller('admin/notification-templates')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
@Roles(USER_ROLES.SUPER_ADMIN)
export class NotificationTemplatesController {
  constructor(private service: NotificationTemplatesService) {}

  @Get()
  @ApiOperation({
    summary:
      'List notification templates (SUPER_ADMIN). Filters: search, code, locale, page, pageSize. ' +
      'Single template: GET /admin/notification-templates/:code?locale=fr',
  })
  list(@Query() query: NotificationTemplateQueryDto) {
    return this.service.list(query);
  }

  @Get(':code')
  @ApiOperation({ summary: 'Get one notification template (?locale= required)' })
  findOne(@Param('code') code: string, @Query('locale') locale?: string) {
    return this.service.findOne(code, locale);
  }

  @Post()
  @ApiOperation({ summary: 'Create a notification template (composite key code+locale)' })
  create(@Body() dto: CreateNotificationTemplateDto) {
    return this.service.create(dto);
  }

  @Patch(':code')
  @ApiOperation({ summary: 'Update template title/body (?locale= required)' })
  update(
    @Param('code') code: string,
    @Query('locale') locale: string | undefined,
    @Body() dto: UpdateNotificationTemplateDto,
  ) {
    return this.service.update(code, locale, dto);
  }

  @Delete(':code')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a notification template (?locale= required)' })
  remove(@Param('code') code: string, @Query('locale') locale?: string) {
    return this.service.remove(code, locale);
  }
}
