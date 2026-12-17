import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  Param,
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiParam,
  ApiBody,
} from '@nestjs/swagger';
import { OffersService } from './offers.service.js';
import { CreateOfferDto, SelectOfferDto } from './dto/offer.dto.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { GetUser } from '../../common/decorators/get-user.decorator.js';
import { Permissions } from '../../common/decorators/permissions.decorator.js';

@ApiTags('Offers')
@ApiBearerAuth('access-token')
@Controller('offers')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
export class OffersController {
  constructor(private offers: OffersService) {}

  @Post()
  @Permissions('offers:create')
  @ApiOperation({ summary: 'Create an offer (provider) - valid 24h' })
  @ApiBody({ type: CreateOfferDto })
  @ApiResponse({ status: 201, description: 'Offer created' })
  @ApiResponse({
    status: 400,
    description: 'Validation error or offer already accepted',
  })
  @ApiResponse({ status: 403, description: 'Provider not approved' })
  create(@Body() dto: CreateOfferDto, @GetUser() user: any) {
    return this.offers.create(dto, user.id);
  }

  @Get()
  @Permissions('offers:read:own', 'offers:read:operational', 'offers:read:all')
  @ApiOperation({ summary: 'List offers (filtered by role)' })
  @ApiResponse({ status: 200, description: 'List of offers' })
  findAll(
    @GetUser() user: any,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.offers.findAll(user, {
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Get(':id')
  @Permissions('offers:read:own', 'offers:read:operational', 'offers:read:all')
  @ApiOperation({ summary: 'Get offer by ID' })
  @ApiParam({ name: 'id', description: 'Offer UUID' })
  @ApiResponse({ status: 200, description: 'Offer found' })
  @ApiResponse({ status: 404, description: 'Not found' })
  findOne(@Param('id') id: string, @GetUser() user: any) {
    return this.offers.findOne(id, user);
  }

  @Post(':id/accept')
  @Permissions('offers:select:own')
  @ApiOperation({
    summary: 'Accept an offer (client) - locks selection, rejects others',
  })
  @ApiParam({ name: 'id', description: 'Offer UUID' })
  @ApiBody({ type: SelectOfferDto })
  @ApiResponse({ status: 200, description: 'Offer accepted, others rejected' })
  @ApiResponse({
    status: 400,
    description: 'Offer expired, already processed, or not pending',
  })
  @ApiResponse({ status: 403, description: 'Not authorized' })
  select(@Body() dto: SelectOfferDto, @GetUser() user: any) {
    return this.offers.select(dto, user);
  }
}
