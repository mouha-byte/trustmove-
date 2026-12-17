import { Module } from '@nestjs/common';
import { AdminService } from './admin.service.js';
import { AdminSettingsService } from './admin-settings.service.js';
import { AdminController } from './admin.controller.js';
import { AdminDashboardService } from './admin-dashboard.service.js';
import { IntegrationsController } from './integrations.controller.js';
import { ServiceTypesController } from './service-types.controller.js';
import { ServiceTypesService } from './service-types.service.js';
import { RegionsController } from './regions.controller.js';
import { RegionsService } from './regions.service.js';
import { LocationsController } from './locations.controller.js';
import { LocationsService } from './locations.service.js';
import { DocumentTypesController } from './document-types.controller.js';
import { DocumentTypesService } from './document-types.service.js';
import { FormFieldsController } from './form-fields.controller.js';
import { FormFieldsService } from './form-fields.service.js';
import { NotificationTemplatesController } from './notification-templates.controller.js';
import { NotificationTemplatesService } from './notification-templates.service.js';
import { ConfigModule } from '@nestjs/config';
import { KonnectService } from '../payments/konnect.service.js';
import { OneSignalService } from '../notifications/onesignal.service.js';
import { BrevoService } from '../email/brevo.service.js';
import { SupabaseModule } from '../../database/supabase.module.js';
import { WhatsAppModule } from '../whatsapp/whatsapp.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { EmailModule } from '../email/email.module.js';

@Module({
  imports: [
    ConfigModule,
    SupabaseModule,
    WhatsAppModule,
    PaymentsModule,
    NotificationsModule,
    EmailModule,
  ],
  providers: [
    AdminService,
    AdminDashboardService,
    AdminSettingsService,
    ServiceTypesService,
    RegionsService,
    LocationsService,
    DocumentTypesService,
    FormFieldsService,
    NotificationTemplatesService,
  ],
  controllers: [
    AdminController,
    IntegrationsController,
    ServiceTypesController,
    RegionsController,
    LocationsController,
    DocumentTypesController,
    FormFieldsController,
    NotificationTemplatesController,
  ],
  exports: [AdminService],
})
export class AdminModule {}
