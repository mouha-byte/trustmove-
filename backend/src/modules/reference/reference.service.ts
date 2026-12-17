import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';

/**
 * Read-only access to the public reference/catalog tables.
 * All data comes from Supabase so database changes are reflected live.
 */
@Injectable()
export class ReferenceService {
  constructor(private supabase: SupabaseService) {}

  statuses() {
    return this.supabase.findAllStatuses();
  }
  clientTypes() {
    return this.supabase.findAllClientTypes();
  }
  providerTypes() {
    return this.supabase.findAllProviderTypes();
  }
  verificationStatuses() {
    return this.supabase.findAllVerificationStatuses();
  }
  kinds() {
    return this.supabase.findAllKinds();
  }
  updateModes() {
    return this.supabase.findAllUpdateModes();
  }
  regions() {
    return this.supabase.findAllRegions();
  }
  locations(regionId?: number, kindId?: number) {
    return this.supabase.findAllLocations({ regionId, kindId });
  }
  serviceTypes(kindId?: number) {
    return this.supabase.findAllServiceTypes({ kindId });
  }
  documentTypes() {
    return this.supabase.findAllDocumentTypes();
  }
  inclusionItems() {
    return this.supabase.findAllInclusionItems();
  }
  stageTemplates(kind?: string, kindId?: number) {
    return this.supabase.findAllStageTemplates({ kind, kindId });
  }
  exchangeRates() {
    return this.supabase.findLatestExchangeRates();
  }
  notificationTemplates(code?: string) {
    return this.supabase.findNotificationTemplates(code);
  }
}
