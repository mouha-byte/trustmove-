import {
  Controller,
  Get,
  Patch,
  Post,
  Body,
  UseGuards,
  Param,
  Query,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiBody,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { AdminService } from './admin.service.js';
import { AdminDashboardService } from './admin-dashboard.service.js';
import { AdminSettingsService } from './admin-settings.service.js';
import {
  UpdateSettingDto,
  ValidateDocumentDto,
  DecideProviderVerificationDto,
  SetUserPasswordDto,
} from './dto/admin.dto.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { Permissions } from '../../common/decorators/permissions.decorator.js';
import { GetUser } from '../../common/decorators/get-user.decorator.js';
import { USER_ROLES } from '../../common/auth/roles.js';

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Controller('admin')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
@Roles(USER_ROLES.SUPER_ADMIN)
export class AdminController {
  constructor(
    private admin: AdminService,
    private adminDashboard: AdminDashboardService,
    private adminSettings: AdminSettingsService,
  ) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Get the minimal operational dataset for the admin dashboard' })
  @ApiResponse({ status: 200, description: 'Admin dashboard data' })
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions(
    'users:read:all',
    'transits:read:all',
    'transits:read:operational',
    'offers:read:all',
    'offers:read:operational',
    'payments:read:all',
    'payments:read:operational',
    'admin:providers:read',
  )
  getDashboard(@GetUser() user: any) {
    return this.adminDashboard.getDashboard(user.id, user.role);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Audit trail, newest first (SUPER_ADMIN)' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'pageSize', required: false, type: Number, example: 50 })
  @ApiResponse({ status: 200, description: 'Paginated audit entries' })
  @Permissions('audit-logs:read')
  auditLogs(@Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    const positive = (v: string | undefined, fallback: number, max: number) =>
      Math.min(Math.max(Math.trunc(Number(v)) || fallback, 1), max);
    return this.admin.auditLogs(
      positive(page, 1, 100_000),
      positive(pageSize, 50, 100),
    );
  }

  @Get('settings')
  @ApiOperation({ summary: 'Get all dynamic settings' })
  @ApiResponse({ status: 200, description: 'Settings list' })
  @Permissions('settings:read')
  settings() {
    return this.adminSettings.getSettings();
  }

  @Get('whatsapp-settings')
  @ApiOperation({
    summary:
      'Effective WhatsApp contact configuration (whatsapp_settings singleton + app_settings fallback). ' +
      'Writable via PATCH /admin/settings with the whatsapp_* keys.',
  })
  @ApiResponse({ status: 200, description: 'WhatsApp settings' })
  @Permissions('settings:read')
  whatsappSettings() {
    return this.adminSettings.getWhatsappSettings();
  }

  @Patch('settings')
  @ApiOperation({ summary: 'Create or update a setting' })
  @ApiBody({ type: UpdateSettingDto })
  @ApiResponse({ status: 200, description: 'Setting saved' })
  @Permissions('settings:write')
  updateSetting(@Body() dto: UpdateSettingDto, @GetUser() user: any) {
    return this.adminSettings.updateSetting(dto, user.id);
  }

  // Both routes keep the class-level SUPER_ADMIN restriction.
  @Post('users/:userId/unlock')
  @ApiOperation({ summary: 'Unlock an account locked after failed logins' })
  @Permissions('users:update:status')
  unlockUser(
    @Param('userId', ParseUUIDPipe) userId: string,
    @GetUser() user: any,
  ) {
    return this.admin.unlockUser(userId, user.id);
  }

  @Post('users/:userId/password')
  @ApiOperation({
    summary: 'Set a new password for a user and revoke their sessions',
  })
  @ApiBody({ type: SetUserPasswordDto })
  @Permissions('users:update:status')
  setUserPassword(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: SetUserPasswordDto,
    @GetUser() user: any,
  ) {
    return this.admin.setUserPassword(userId, dto.password, user.id);
  }

  @Post('documents/validate')
  @ApiOperation({
    summary:
      'Account-level provider validation (activates/suspends the TRANSITAIRE account). ' +
      'Per-document review is PATCH /api/documents/:id/verify — the two workflows are independent.',
  })
  @ApiBody({ type: ValidateDocumentDto })
  @ApiResponse({
    status: 200,
    description: 'Document validated, account status updated',
  })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 403, description: 'Not a provider' })
  @Permissions('documents:validate')
  validateDocument(@Body() dto: ValidateDocumentDto, @GetUser() user: any) {
    return this.admin.validateDocument(dto, user.id);
  }

  @Post('providers/verification')
  @ApiOperation({
    summary: 'Approve / reject / reset a professional account verification',
  })
  @ApiBody({ type: DecideProviderVerificationDto })
  @ApiResponse({ status: 200, description: 'Verification decision recorded' })
  @ApiResponse({ status: 404, description: 'User or profile not found' })
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions('professional:approve', 'professional:reject')
  decideProviderVerification(
    @Body() dto: DecideProviderVerificationDto,
    @GetUser() user: any,
  ) {
    return this.admin.decideProviderVerification(dto, user.id);
  }

  // Provider verification queue — READ access for both admin roles.
  // Declared before the :providerId routes for clarity (no path conflict:
  // 'verification' is a literal segment, never a provider profile UUID).
  @Get('providers/verification')
  @ApiOperation({
    summary:
      'Provider verification queue. Optional filters: status (verification_status code, default PENDING), page/pageSize.',
  })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiResponse({ status: 200, description: 'Verification queue' })
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions('admin:providers:read')
  getProviderVerificationQueue(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const toInt = (v?: string) => {
      const n = v != null ? Number(v) : NaN;
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
    };
    return this.admin.getProviderVerificationQueue({
      status,
      page: toInt(page),
      pageSize: toInt(pageSize),
    });
  }

  // Provider document READ endpoints — viewing documents is not the same
  // permission as validating/approving them. Both admin roles may read;
  // write operations keep their own stricter decorators.
  @Get('providers/:providerId/documents')
  @ApiOperation({
    summary:
      'Get documents for a provider (admin). Optional filters: verificationStatus, documentType (code), page/pageSize for a paginated envelope.',
  })
  @ApiParam({ name: 'providerId', description: 'Provider profile ID (UUID)' })
  @ApiQuery({ name: 'verificationStatus', required: false })
  @ApiQuery({ name: 'documentType', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiResponse({ status: 200, description: 'Provider documents list' })
  @ApiResponse({ status: 404, description: 'Provider not found' })
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions(
    'admin:providers:read',
    'professional:approve',
    'professional:reject',
    'documents:validate',
  )
  async getProviderDocuments(
    @Param('providerId', ParseUUIDPipe) providerId: string,
    @Query('verificationStatus') verificationStatus?: string,
    @Query('documentType') documentType?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const provider = await this.admin.findProviderProfileById(providerId);
    if (!provider) {
      throw new (await import('@nestjs/common')).NotFoundException('Fournisseur introuvable');
    }
    const toInt = (v?: string) => {
      const n = v != null ? Number(v) : NaN;
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
    };
    return this.admin.getProviderDocuments(providerId, {
      verificationStatus,
      documentType,
      page: toInt(page),
      pageSize: toInt(pageSize),
    });
  }

  @Get('providers/:providerId/document-requirements')
  @ApiOperation({
    summary:
      'Per-document-type review matrix for a provider: required/optional, latest status (missing/pending/approved/rejected/expired) derived from document_types configuration.',
  })
  @ApiParam({ name: 'providerId', description: 'Provider profile ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Document requirements matrix' })
  @ApiResponse({ status: 404, description: 'Provider not found' })
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions(
    'admin:providers:read',
    'professional:approve',
    'professional:reject',
    'documents:validate',
  )
  async getProviderDocumentRequirements(
    @Param('providerId', ParseUUIDPipe) providerId: string,
  ) {
    const provider = await this.admin.findProviderProfileById(providerId);
    if (!provider) {
      throw new (await import('@nestjs/common')).NotFoundException('Fournisseur introuvable');
    }
    return this.admin.getProviderDocumentRequirements(providerId);
  }

  @Get('providers/:providerId/documents/:documentId')
  @ApiOperation({ summary: 'Get provider document metadata (admin)' })
  @ApiParam({ name: 'providerId', description: 'Provider profile ID (UUID)' })
  @ApiParam({ name: 'documentId', description: 'Document ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Document metadata' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions(
    'admin:providers:read',
    'professional:approve',
    'professional:reject',
    'documents:validate',
  )
  async getProviderDocument(
    @Param('providerId', ParseUUIDPipe) providerId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return this.admin.getProviderDocumentById(providerId, documentId);
  }

  @Get('providers/:providerId/documents/:documentId/preview')
  @ApiOperation({ summary: 'Get signed preview URL for provider document (admin)' })
  @ApiParam({ name: 'providerId', description: 'Provider profile ID (UUID)' })
  @ApiParam({ name: 'documentId', description: 'Document ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Signed preview URL' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions(
    'admin:providers:read',
    'professional:approve',
    'professional:reject',
    'documents:validate',
  )
  async previewProviderDocument(
    @Param('providerId', ParseUUIDPipe) providerId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @GetUser() user: any,
  ) {
    return this.admin.downloadProviderDocument(providerId, documentId, user.id);
  }

  @Get('providers/:providerId/documents/:documentId/download')
  @ApiOperation({ summary: 'Get signed download URL for provider document (admin)' })
  @ApiParam({ name: 'providerId', description: 'Provider profile ID (UUID)' })
  @ApiParam({ name: 'documentId', description: 'Document ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Signed download URL' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions(
    'admin:providers:read',
    'professional:approve',
    'professional:reject',
    'documents:validate',
  )
  async downloadProviderDocument(
    @Param('providerId', ParseUUIDPipe) providerId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @GetUser() user: any,
  ) {
    return this.admin.downloadProviderDocument(providerId, documentId, user.id);
  }

}
