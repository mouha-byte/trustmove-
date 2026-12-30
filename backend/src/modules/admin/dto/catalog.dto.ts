import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { I18N_LOCALES } from '../catalog.utils.js';

/**
 * DTOs for the Réglages administration catalog endpoints.
 *
 * Security boundary: these DTOs only control *display/reference* data
 * (catalog labels, zones, document types, form-field hints, notification
 * copy). Backend DTOs and business logic remain authoritative — making a
 * field optional here never weakens API validation.
 */

const CODE_REGEX = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export class CatalogQueryDto {
  @ApiPropertyOptional({ description: 'Case-insensitive search on code/names' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by active flag (true/false)' })
  @IsOptional()
  @IsString()
  active?: string;

  @ApiPropertyOptional({ description: 'Page number (1-based)', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ description: 'Page size (max 200)', default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class ServiceTypeQueryDto extends CatalogQueryDto {
  @ApiPropertyOptional({ description: 'Filter by kind code (e.g. customs, transport)' })
  @IsOptional()
  @IsString()
  kind?: string;
}

export class LocationQueryDto extends CatalogQueryDto {
  @ApiPropertyOptional({ description: 'Filter by region id' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  regionId?: number;
}

export class DocumentTypeQueryDto extends CatalogQueryDto {
  @ApiPropertyOptional({ enum: ['provider', 'request', 'any'] })
  @IsOptional()
  @IsIn(['provider', 'request', 'any'])
  appliesTo?: string;
}

export class FormFieldQueryDto extends CatalogQueryDto {
  @ApiPropertyOptional({ description: 'Filter by form code' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  formCode?: string;

  @ApiPropertyOptional({ description: 'Filter by field type' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  fieldType?: string;

  @ApiPropertyOptional({ description: 'Filter by required flag (true/false)' })
  @IsOptional()
  @IsString()
  isRequired?: string;
}

export class NotificationTemplateQueryDto extends CatalogQueryDto {
  @ApiPropertyOptional({ description: 'Exact template code filter' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  code?: string;

  @ApiPropertyOptional({ enum: I18N_LOCALES })
  @IsOptional()
  @IsIn([...I18N_LOCALES])
  locale?: string;
}

// ---------- service_types ----------

export class CreateServiceTypeDto {
  @ApiProperty({ example: 'air_freight', description: 'Unique lowercase code' })
  @IsString()
  @Matches(CODE_REGEX)
  code: string;

  @ApiPropertyOptional({
    description: 'Kind code from the kinds table (e.g. customs, transport). Alternative to kindId.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  kind?: string;

  @ApiPropertyOptional({ description: 'Kind id from the kinds table. Alternative to kind.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  kindId?: number;

  @ApiProperty({
    example: { fr: 'Fret aérien', ar: 'شحن جوي', en: 'Air freight' },
    description: 'Translations — at least one of fr/ar/en required',
  })
  @IsObject()
  nameI18n: Record<string, string>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateServiceTypeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(CODE_REGEX)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  kind?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  kindId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  nameI18n?: Record<string, string>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

// ---------- regions ----------

export class CreateRegionDto {
  @ApiProperty({ example: 'nabeul' })
  @IsString()
  @Matches(CODE_REGEX)
  code: string;

  @ApiProperty({ example: 'TN', description: 'ISO country code' })
  @IsString()
  @Matches(/^[A-Za-z]{2}$/, { message: 'country doit être un code ISO à 2 lettres' })
  country: string;

  @ApiPropertyOptional({ description: 'Parent region id (hierarchy)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  parentId?: number;

  @ApiProperty({ example: { fr: 'Nabeul', ar: 'نابل', en: 'Nabeul' } })
  @IsObject()
  nameI18n: Record<string, string>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateRegionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(CODE_REGEX)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{2}$/)
  country?: string;

  @ApiPropertyOptional({ nullable: true, description: 'Set null to remove the parent' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  parentId?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  nameI18n?: Record<string, string>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

// ---------- locations ----------

export class CreateLocationDto {
  @ApiProperty({ example: 'port_goletta' })
  @IsString()
  @Matches(CODE_REGEX)
  code: string;

  @ApiPropertyOptional({
    description: 'Kind code from the kinds table (port, airport, city). Alternative to kindId.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  kind?: string;

  @ApiPropertyOptional({ description: 'Kind id from the kinds table. Alternative to kind.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  kindId?: number;

  @ApiProperty({ example: 'TN' })
  @IsString()
  @Matches(/^[A-Za-z]{2}$/)
  country: string;

  @ApiPropertyOptional({ description: 'Region id. Empty for a place outside Tunisia.', nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  regionId?: number | null;

  @ApiProperty({ example: { fr: 'Port de la Goulette', ar: 'ميناء حلق الوادي', en: 'La Goulette port' } })
  @IsObject()
  nameI18n: Record<string, string>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateLocationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(CODE_REGEX)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  kind?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  kindId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{2}$/)
  country?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  regionId?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  nameI18n?: Record<string, string>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

// ---------- document_types ----------

export const DOCUMENT_APPLIES_TO = ['provider', 'request', 'any'] as const;
export const DOCUMENT_REQUIRED_FOR = [
  'verification',
  'clearance',
  'transport',
  'optional',
] as const;

export class CreateDocumentTypeDto {
  @ApiProperty({ example: 'phyto_certificate' })
  @IsString()
  @Matches(CODE_REGEX)
  code: string;

  @ApiProperty({ enum: DOCUMENT_APPLIES_TO, description: 'Who the document applies to' })
  @IsIn([...DOCUMENT_APPLIES_TO])
  appliesTo: string;

  @ApiPropertyOptional({
    enum: DOCUMENT_REQUIRED_FOR,
    nullable: true,
    description: 'Required-for rule; null/omitted = optional',
  })
  @IsOptional()
  @IsIn([...DOCUMENT_REQUIRED_FOR])
  requiredFor?: string | null;

  @ApiProperty({ example: { fr: 'Certificat phytosanitaire', ar: 'شهادة صحية نباتية', en: 'Phytosanitary certificate' } })
  @IsObject()
  nameI18n: Record<string, string>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateDocumentTypeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(CODE_REGEX)
  code?: string;

  @ApiPropertyOptional({ enum: DOCUMENT_APPLIES_TO })
  @IsOptional()
  @IsIn([...DOCUMENT_APPLIES_TO])
  appliesTo?: string;

  @ApiPropertyOptional({ enum: DOCUMENT_REQUIRED_FOR, nullable: true })
  @IsOptional()
  @IsIn([...DOCUMENT_REQUIRED_FOR])
  requiredFor?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  nameI18n?: Record<string, string>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

// ---------- form_field_definitions ----------

// Must match the DB CHECK constraint on form_field_definitions.field_type
// (verified against the live schema) and the frontend FORM_FIELD_TYPES list.
export const FORM_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'select',
  'checkbox',
  'file',
  'email',
  'phone',
] as const;

export class CreateFormFieldDto {
  @ApiProperty({ example: 'transit_request', description: 'Logical form identifier' })
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9_-]{0,62}$/, {
    message: 'formCode invalide (minuscules, chiffres, _ et -)',
  })
  formCode: string;

  @ApiProperty({ example: 'goods_description' })
  @IsString()
  @Matches(/^[a-zA-Z][a-zA-Z0-9_]{0,62}$/, {
    message: 'fieldCode invalide',
  })
  fieldCode: string;

  @ApiProperty({ example: { fr: 'Description des marchandises', ar: 'وصف البضائع', en: 'Goods description' } })
  @IsObject()
  labelI18n: Record<string, string>;

  @ApiProperty({ enum: FORM_FIELD_TYPES })
  @IsIn([...FORM_FIELD_TYPES])
  fieldType: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'Display-only rules (minLength, maxLength, pattern, min, max). Never overrides backend DTO validation.',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  validationRules?: Record<string, unknown>;

  @ApiPropertyOptional({ type: 'array', items: { type: 'object' } })
  @IsOptional()
  options?: Record<string, unknown>[];

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  displayOrder?: number;
}

export class UpdateFormFieldDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9_-]{0,62}$/)
  formCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z][a-zA-Z0-9_]{0,62}$/)
  fieldCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  labelI18n?: Record<string, string>;

  @ApiPropertyOptional({ enum: FORM_FIELD_TYPES })
  @IsOptional()
  @IsIn([...FORM_FIELD_TYPES])
  fieldType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  validationRules?: Record<string, unknown> | null;

  @ApiPropertyOptional({ type: 'array', items: { type: 'object' } })
  @IsOptional()
  options?: Record<string, unknown>[] | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  displayOrder?: number;
}

// ---------- notification_templates ----------

export const NOTIFICATION_LOCALES = I18N_LOCALES;

export class CreateNotificationTemplateDto {
  @ApiProperty({ example: 'OFFER_RECEIVED', description: 'Upper-snake event code' })
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,62}$/, {
    message: 'code doit être en MAJUSCULES_SNAKE_CASE',
  })
  code: string;

  @ApiProperty({ enum: NOTIFICATION_LOCALES })
  @IsIn([...NOTIFICATION_LOCALES])
  locale: string;

  @ApiProperty({ example: 'Nouvelle offre reçue' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string;

  @ApiProperty({ example: 'Un prestataire a soumis une offre pour votre demande.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  body: string;
}

export class UpdateNotificationTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,62}$/)
  code?: string;

  @ApiPropertyOptional({ enum: NOTIFICATION_LOCALES })
  @IsOptional()
  @IsIn([...NOTIFICATION_LOCALES])
  locale?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  body?: string;
}
