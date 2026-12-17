import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { Public } from '../../common/guards/jwt-auth.guard.js';
import { ReferenceService } from './reference.service.js';

@ApiTags('Reference Data')
@Controller('reference')
export class ReferenceController {
  constructor(private reference: ReferenceService) {}

  @Public()
  @Get('statuses')
  @ApiOperation({ summary: 'List account statuses' })
  statuses() {
    return this.reference.statuses();
  }

  @Public()
  @Get('client-types')
  @ApiOperation({ summary: 'List client types' })
  clientTypes() {
    return this.reference.clientTypes();
  }

  @Public()
  @Get('provider-types')
  @ApiOperation({ summary: 'List provider types' })
  providerTypes() {
    return this.reference.providerTypes();
  }

  @Public()
  @Get('verification-statuses')
  @ApiOperation({ summary: 'List verification statuses' })
  verificationStatuses() {
    return this.reference.verificationStatuses();
  }

  @Public()
  @Get('kinds')
  @ApiOperation({ summary: 'List kinds' })
  kinds() {
    return this.reference.kinds();
  }

  @Public()
  @Get('update-modes')
  @ApiOperation({ summary: 'List stage update modes' })
  updateModes() {
    return this.reference.updateModes();
  }

  @Public()
  @Get('regions')
  @ApiOperation({ summary: 'List regions' })
  regions() {
    return this.reference.regions();
  }

  @Public()
  @Get('locations')
  @ApiOperation({
    summary: 'List locations (optional filters: regionId, kindId)',
  })
  @ApiQuery({ name: 'regionId', required: false, type: Number })
  @ApiQuery({ name: 'kindId', required: false, type: Number })
  locations(
    @Query('regionId') regionId?: string,
    @Query('kindId') kindId?: string,
  ) {
    return this.reference.locations(
      regionId ? Number(regionId) : undefined,
      kindId ? Number(kindId) : undefined,
    );
  }

  @Public()
  @Get('service-types')
  @ApiOperation({ summary: 'List service types (optional filter: kindId)' })
  @ApiQuery({ name: 'kindId', required: false, type: Number })
  serviceTypes(@Query('kindId') kindId?: string) {
    return this.reference.serviceTypes(kindId ? Number(kindId) : undefined);
  }

  @Public()
  @Get('document-types')
  @ApiOperation({ summary: 'List document types' })
  documentTypes() {
    return this.reference.documentTypes();
  }

  @Public()
  @Get('inclusion-items')
  @ApiOperation({ summary: 'List inclusion items' })
  inclusionItems() {
    return this.reference.inclusionItems();
  }

  @Public()
  @Get('stage-templates')
  @ApiOperation({
    summary: 'List stage templates (optional filters: kind, kindId)',
  })
  @ApiQuery({ name: 'kind', required: false, type: String })
  @ApiQuery({ name: 'kindId', required: false, type: Number })
  stageTemplates(
    @Query('kind') kind?: string,
    @Query('kindId') kindId?: string,
  ) {
    return this.reference.stageTemplates(
      kind,
      kindId ? Number(kindId) : undefined,
    );
  }

  @Public()
  @Get('exchange-rates')
  @ApiOperation({ summary: 'List latest exchange rates to TND' })
  exchangeRates() {
    return this.reference.exchangeRates();
  }

  @Public()
  @Get('notification-templates')
  @ApiOperation({
    summary: 'List notification templates (optional filter: code)',
  })
  @ApiQuery({ name: 'code', required: false, type: String })
  notificationTemplates(@Query('code') code?: string) {
    return this.reference.notificationTemplates(code);
  }
}
