import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  UseGuards,
  Req,
  Query,
  Delete,
  Patch,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiQuery,
} from '@nestjs/swagger';
import { PaymentsService } from './payments.service.js';
import {
  CreatePaymentDto,
  WebhookPaymentDto,
  ConfirmLocalPaymentDto,
  ReconcilePaymentsDto,
  CancelPaymentDto,
} from './dto/payment.dto.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { GetUser } from '../../common/decorators/get-user.decorator.js';
import { Permissions } from '../../common/decorators/permissions.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { Request } from 'express';
import { USER_ROLES } from '../../common/auth/roles.js';

@ApiTags('Payments')
@ApiBearerAuth('access-token')
@Controller('payments')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
export class PaymentsController {
  constructor(private payments: PaymentsService) {}

  @Post()
  @Permissions('payments:create', 'payments:read:own')
  @ApiOperation({
    summary:
      'Create payment with server-side amount calculation and idempotency',
  })
  @ApiBody({ type: CreatePaymentDto })
  @ApiResponse({ status: 201, description: 'Payment created' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 409, description: 'Duplicate payment (idempotency)' })
  create(@Body() dto: CreatePaymentDto, @GetUser() user: any) {
    return this.payments.create(dto, user.id);
  }

  @Get()
  @Permissions(
    'payments:read:own',
    'payments:read:operational',
    'payments:read:all',
  )
  @ApiOperation({ summary: 'List payments with pagination (filtered by role)' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'pageSize', required: false, type: Number, example: 20 })
  @ApiResponse({ status: 200, description: 'Paginated list of payments' })
  findAll(
    @GetUser() user: any,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.payments.findAll(user, {
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 20,
    });
  }

  @Get('quote')
  @Permissions(
    'payments:read:own',
    'payments:read:operational',
    'payments:read:all',
  )
  @ApiOperation({
    summary:
      'Get TrustMove commission quote for a request (server-side computed)',
  })
  @ApiQuery({ name: 'requestId', required: true, type: String })
  @ApiResponse({ status: 200, description: 'Payment quote' })
  quote(@Query('requestId') requestId: string, @GetUser() user: any) {
    return this.payments.quote(requestId, user);
  }

  @Get(':id')
  @Permissions(
    'payments:read:own',
    'payments:read:operational',
    'payments:read:all',
  )
  @ApiOperation({ summary: 'Get payment by ID with transactions' })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiResponse({ status: 200, description: 'Payment found' })
  @ApiResponse({ status: 404, description: 'Not found' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  findOne(@Param('id') id: string, @GetUser() user: any) {
    return this.payments.findOne(id, user);
  }

  @Post('webhook/:provider')
  @ApiOperation({
    summary: 'Generic payment gateway webhook (public endpoint)',
  })
  @ApiParam({
    name: 'provider',
    description: 'Gateway provider (e.g., konnect, stripe, paypal)',
  })
  @ApiBody({ type: WebhookPaymentDto })
  @ApiResponse({ status: 200, description: 'Webhook processed' })
  @ApiResponse({ status: 404, description: 'Payment not found' })
  @ApiResponse({ status: 403, description: 'Invalid signature' })
  webhook(
    @Param('provider') provider: string,
    @Body() dto: WebhookPaymentDto,
    @Req() req: Request,
  ) {
    const rawPayload = JSON.stringify(req.body ?? {});
    const payload = Object.assign({ provider }, dto);
    return this.payments.webhook(payload as any, rawPayload);
  }

  @Post('webhook/konnect')
  @ApiOperation({
    summary: 'Konnect payment gateway webhook (public endpoint)',
  })
  @ApiBody({ type: WebhookPaymentDto })
  @ApiResponse({ status: 200, description: 'Webhook processed' })
  @ApiResponse({ status: 404, description: 'Payment not found' })
  @ApiResponse({ status: 403, description: 'Invalid Konnect signature' })
  konnectWebhook(@Body() dto: WebhookPaymentDto, @Req() req: Request) {
    const rawPayload = JSON.stringify(req.body ?? {});
    return this.payments.konnectWebhook(dto, rawPayload);
  }

  @Post(':id/confirm-local')
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions('payments:confirm:local')
  @ApiOperation({ summary: 'Admin confirm local payment (manual validation)' })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiBody({ type: ConfirmLocalPaymentDto })
  @ApiResponse({ status: 200, description: 'Payment confirmed' })
  @ApiResponse({ status: 403, description: 'Forbidden (admin only)' })
  @ApiResponse({ status: 400, description: 'Invalid state transition' })
  confirmLocal(
    @Param('id') id: string,
    @Body() dto: ConfirmLocalPaymentDto,
    @GetUser() user: any,
  ) {
    return this.payments.adminValidate(id, dto.status, user.id, dto);
  }

  @Post('reconcile')
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions('payments:reconcile')
  @ApiOperation({ summary: 'Run payment reconciliation (admin only)' })
  @ApiBody({ type: ReconcilePaymentsDto })
  @ApiResponse({ status: 200, description: 'Reconciliation completed' })
  @ApiResponse({ status: 403, description: 'Forbidden (admin only)' })
  reconcile(@Body() dto: ReconcilePaymentsDto, @GetUser() user: any) {
    return this.payments.reconcile(dto, user.id);
  }

  @Post(':id/verify-gateway')
  @Roles(USER_ROLES.SUPER_ADMIN, USER_ROLES.RESPONSABLE_OPERATIONS)
  @Permissions('payments:verify:gateway')
  @ApiOperation({
    summary: 'Verify payment status directly with gateway (admin only)',
  })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiResponse({ status: 200, description: 'Verification result' })
  @ApiResponse({ status: 403, description: 'Forbidden (admin only)' })
  @ApiResponse({ status: 400, description: 'Not a gateway payment' })
  verifyGateway(@Param('id') id: string) {
    return this.payments.verifyWithGateway(id);
  }

  @Patch(':id/cancel')
  @Permissions('payments:cancel', 'payments:read:own')
  @ApiOperation({
    summary: 'Cancel a pending payment (client can cancel own pending payment)',
  })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiBody({ type: CancelPaymentDto })
  @ApiResponse({ status: 200, description: 'Payment cancelled' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({
    status: 400,
    description: 'Cannot cancel payment in current state',
  })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelPaymentDto,
    @GetUser() user: any,
  ) {
    return this.payments.cancelPayment(id, user.id, dto?.reason);
  }
}
