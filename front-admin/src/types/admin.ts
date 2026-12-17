/**
 * Types for the Réglages admin catalog CRUD APIs.
 *
 * Backend contract (NestJS + Supabase): rows mirror the reference tables
 * (snake_case columns, `*_i18n` jsonb translations). Admin DTOs follow the
 * project convention of camelCase request bodies; responses may be either
 * snake_case rows or mapped camelCase DTOs — normalizers in
 * `lib/adminCatalog.ts` accept both.
 */

/** Localized text blob stored in `*_i18n` jsonb columns. */
export interface I18nText {
  fr?: string;
  ar?: string;
  en?: string;
  [locale: string]: string | undefined;
}

export interface ServiceType {
  id: number;
  code: string;
  kind: string;
  kindId: number;
  nameI18n: I18nText;
  active: boolean;
}

export interface Region {
  id: number;
  code: string;
  country: string;
  parentId: number | null;
  nameI18n: I18nText;
  active: boolean;
}

export interface Location {
  id: number;
  code: string;
  kind: string;
  country: string;
  regionId: number | null;
  kindId: number;
  nameI18n: I18nText;
  active: boolean;
}

export interface DocumentTypeAdmin {
  id: number;
  code: string;
  appliesTo: string;
  requiredFor: string | null;
  nameI18n: I18nText;
  active: boolean;
}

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
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

export interface FormFieldOption {
  value: string;
  label?: I18nText | string;
}

export interface FormFieldDefinition {
  id: string;
  formCode: string;
  fieldCode: string;
  labelI18n: I18nText;
  fieldType: FormFieldType | string;
  isRequired: boolean;
  isActive: boolean;
  validationRules: Record<string, unknown>;
  options: FormFieldOption[];
  displayOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface NotificationTemplate {
  /** Composite key parts — backend PK is (code, locale). */
  code: string;
  locale: string;
  title: string;
  body: string;
}

/** Result of a catalog list call: `managed=false` means the admin API is not
 * deployed yet and rows come from the public read-only reference endpoint. */
export interface CatalogList<T> {
  rows: T[];
  managed: boolean;
}

// --- Mutation payloads (camelCase DTO convention) ---

export interface ServiceTypeInput {
  code: string;
  kind: string;
  kindId: number;
  nameI18n: I18nText;
  active: boolean;
}

export interface RegionInput {
  code: string;
  country: string;
  parentId: number | null;
  nameI18n: I18nText;
  active: boolean;
}

export interface LocationInput {
  code: string;
  kind: string;
  country: string;
  regionId: number | null;
  kindId: number;
  nameI18n: I18nText;
  active: boolean;
}

export interface DocumentTypeInput {
  code: string;
  appliesTo: string;
  requiredFor: string | null;
  nameI18n: I18nText;
  active: boolean;
}

export interface FormFieldInput {
  formCode: string;
  fieldCode: string;
  labelI18n: I18nText;
  fieldType: string;
  isRequired: boolean;
  isActive: boolean;
  validationRules: Record<string, unknown>;
  options: FormFieldOption[];
  displayOrder: number;
}

export interface NotificationTemplateInput {
  code: string;
  locale: string;
  title: string;
  body: string;
}
