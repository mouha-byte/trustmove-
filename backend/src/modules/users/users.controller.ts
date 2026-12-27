import { Controller, Get, Param, Patch, Post, Body, UseGuards } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiParam,
  ApiBody,
} from '@nestjs/swagger';
import { UsersService } from './users.service.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { UpdateProviderProfileDto } from './dto/update-provider-profile.dto.js';
import { UpgradeToProviderDto } from './dto/upgrade-to-provider.dto.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { Permissions } from '../../common/decorators/permissions.decorator.js';
import { USER_ROLES } from '../../common/auth/roles.js';

@ApiTags('Users')
@ApiBearerAuth('access-token')
@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private users: UsersService) {}

  @Get('me')
  @UseGuards(ActiveAccountGuard)
  @Permissions('users:read:own')
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiResponse({ status: 200, description: 'User profile' })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  @ApiResponse({ status: 403, description: 'Account not active' })
  async me(@CurrentUser() user: any) {
    const me: any = await this.users.findOne(user.id);
    // Nothing was sent for review yet: the app shows « Documents manquants »
    // instead of saying the documents are being examined.
    const pro = me?.providerProfile;
    if (pro?.verification_status === 'PENDING' && !pro.documents?.length) {
      me.providerProfile = { ...pro, verification_status: 'INCOMPLETE' };
    }
    return me;
  }

  @Patch('me')
  @UseGuards(ActiveAccountGuard)
  @Permissions('users:update:own')
  @ApiOperation({ summary: 'Update current user profile' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        firstName: { type: 'string' },
        lastName: { type: 'string' },
        fullName: { type: 'string' },
        companyName: { type: 'string', description: 'CLIENT role only' },
        clientType: {
          type: 'string',
          description: 'CLIENT role only — client_types code',
        },
        dateOfBirth: { type: 'string', format: 'date' },
        preferredLanguage: { type: 'string', enum: ['fr', 'ar', 'en'] },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Profile updated' })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  @ApiResponse({ status: 403, description: 'Account not active' })
  updateMe(
    @CurrentUser() user: any,
    @Body() body: UpdateProfileDto,
  ) {
    return this.users.updateMe(user.id, body);
  }

  @Get()
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @ApiOperation({ summary: 'List all users (admin)' })
  @ApiResponse({ status: 200, description: 'List of users' })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  findAll() {
    return this.users.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get user by ID' })
  @ApiParam({ name: 'id', description: 'User UUID' })
  @ApiResponse({ status: 200, description: 'User found' })
  @ApiResponse({ status: 404, description: 'User not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: any) {
    return this.users.findOneScoped(id, user);
  }

  @Patch(':id/status')
  @Roles(USER_ROLES.SUPER_ADMIN)
  @ApiOperation({ summary: 'Update user status (admin)' })
  @ApiParam({ name: 'id', description: 'User UUID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['PENDING', 'APPROVED', 'SUSPENDED'] },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Status updated' })
  @ApiResponse({ status: 404, description: 'User not found' })
  updateStatus(@Param('id') id: string, @Body('status') status: string) {
    return this.users.updateStatus(id, status);
  }

  @Patch('me/provider-profile')
  @UseGuards(ActiveAccountGuard)
  @Permissions('professional:profile:complete', 'users:update:own')
  @ApiOperation({
    summary: 'Complete/update own provider professional profile',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        company: { type: 'string' },
        tradeName: { type: 'string' },
        companyName: { type: 'string' },
        legalRepresentativeName: { type: 'string' },
        contactPhone: { type: 'string' },
        contactEmail: { type: 'string', format: 'email' },
        address: { type: 'string' },
        website: { type: 'string' },
        operations: { type: 'array', items: { type: 'string' } },
        zones: { type: 'array', items: { type: 'string' } },
        services: { type: 'array', items: { type: 'string' } },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Provider profile updated' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  updateProviderProfile(
    @CurrentUser() user: any,
    @Body() body: UpdateProviderProfileDto,
  ) {
    return this.users.updateProviderProfile(user.id, body);
  }

  @Post('me/upgrade-to-provider')
  @UseGuards(ActiveAccountGuard)
  @Permissions('users:update:own')
  @ApiOperation({
    summary:
      'Upgrade the authenticated CLIENT account to a provider account (TRANSITAIRE, …)',
    description:
      'Keeps the same user id, email, phone, password and sessions. Creates a ' +
      'provider_profiles row with verification_status=PENDING — admin ' +
      'document verification is still required before the provider can offer ' +
      'services. CLIENT-side capabilities end with the role switch.',
  })
  @ApiBody({ type: UpgradeToProviderDto })
  @ApiResponse({ status: 201, description: 'Account upgraded to provider' })
  @ApiResponse({ status: 403, description: 'Forbidden or unverified email' })
  @ApiResponse({ status: 409, description: 'Already a provider account' })
  upgradeToProvider(
    @CurrentUser() user: any,
    @Body() body: UpgradeToProviderDto,
  ) {
    return this.users.upgradeToProvider(user.id, body);
  }

  @Get('provider/me/validate')
  @ApiOperation({ summary: 'Validate provider account access' })
  @ApiResponse({ status: 200, description: 'Provider validated' })
  @ApiResponse({ status: 403, description: 'Provider not approved' })
  validateProvider(@CurrentUser() user: any) {
    return this.users.validateProviderAccess(user.id);
  }
}
