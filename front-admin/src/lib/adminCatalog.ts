/**
 * Helpers for the Réglages admin catalog APIs.
 *
 * Admin endpoints may return raw Supabase rows (snake_case) or mapped DTOs
 * (camelCase). The normalizers below accept both shapes and always produce
 * the canonical camelCase interfaces from `types/admin.ts`.
 */

import type {
  CatalogList,
  DocumentTypeAdmin,
  FormFieldDefinition,
  FormFieldOption,
  I18nText,
  Location,
  NotificationTemplate,
  Region,
  ServiceType,
} from '../types/admin';
import { displayText } from './derive';

/** Read a possibly snake_case / camelCase field off an API row. */
function pick(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null) return row[k];
  }
  return undefined;
}

function num(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : (v as number);
  return Number.isFinite(n) ? (n as number) : 0;
}

function str(v: unknown, fallback = ''): string {
  return displayText(v) ?? fallback;
}

function bool(v: unknown, fallback = true): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function i18n(v: unknown): I18nText {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const out: I18nText = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const t = displayText(val);
      if (t) out[k] = t;
    }
    return out;
  }
  const t = displayText(v);
  return t ? { fr: t } : {};
}

/** Best display label for an i18n blob: fr → en → ar → first value → fallback. */
export function i18nLabel(value: unknown, fallback = '—'): string {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const o = value as Record<string, unknown>;
    for (const k of ['fr', 'en', 'ar']) {
      const t = displayText(o[k]);
      if (t) return t;
    }
    for (const v of Object.values(o)) {
      const t = displayText(v);
      if (t) return t;
    }
    return fallback;
  }
  return displayText(value) ?? fallback;
}

/** Extract a rows array from list responses: plain array, {data:[...]}, or paginated envelope. */
export function unwrapRows<T = unknown>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object') {
    const r = res as Record<string, unknown>;
    if (Array.isArray(r.data)) return r.data as T[];
    if (Array.isArray(r.items)) return r.items as T[];
    if (Array.isArray(r.rows)) return r.rows as T[];
  }
  return [];
}

// ---------- row normalizers ----------

export function normalizeServiceType(row: unknown): ServiceType | null {
  const r = row as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const code = str(pick(r, 'code'));
  if (!code) return null;
  return {
    id: num(pick(r, 'id')),
    code,
    kind: str(pick(r, 'kind')),
    kindId: num(pick(r, 'kind_id', 'kindId')),
    nameI18n: i18n(pick(r, 'name_i18n', 'nameI18n')),
    active: bool(pick(r, 'active'), true),
  };
}

export function normalizeRegion(row: unknown): Region | null {
  const r = row as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const code = str(pick(r, 'code'));
  if (!code) return null;
  const parent = pick(r, 'parent_id', 'parentId');
  return {
    id: num(pick(r, 'id')),
    code,
    country: str(pick(r, 'country'), 'TN'),
    parentId: parent == null ? null : num(parent),
    nameI18n: i18n(pick(r, 'name_i18n', 'nameI18n')),
    active: bool(pick(r, 'active'), true),
  };
}

export function normalizeLocation(row: unknown): Location | null {
  const r = row as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const code = str(pick(r, 'code'));
  if (!code) return null;
  const region = pick(r, 'region_id', 'regionId');
  return {
    id: num(pick(r, 'id')),
    code,
    kind: str(pick(r, 'kind')),
    country: str(pick(r, 'country'), 'TN'),
    regionId: region == null ? null : num(region),
    kindId: num(pick(r, 'kind_id', 'kindId')),
    nameI18n: i18n(pick(r, 'name_i18n', 'nameI18n')),
    active: bool(pick(r, 'active'), true),
  };
}

export function normalizeDocumentType(row: unknown): DocumentTypeAdmin | null {
  const r = row as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const code = str(pick(r, 'code'));
  if (!code) return null;
  const requiredFor = pick(r, 'required_for', 'requiredFor');
  return {
    id: num(pick(r, 'id')),
    code,
    appliesTo: str(pick(r, 'applies_to', 'appliesTo')),
    requiredFor: requiredFor == null ? null : str(requiredFor),
    nameI18n: i18n(pick(r, 'name_i18n', 'nameI18n')),
    active: bool(pick(r, 'active'), true),
  };
}

export function normalizeFormField(row: unknown): FormFieldDefinition | null {
  const r = row as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const id = str(pick(r, 'id'));
  const formCode = str(pick(r, 'form_code', 'formCode'));
  const fieldCode = str(pick(r, 'field_code', 'fieldCode'));
  if (!id || !formCode || !fieldCode) return null;
  const rawOptions = pick(r, 'options');
  const options: FormFieldOption[] = Array.isArray(rawOptions)
    ? rawOptions
        .map((o) => {
          if (typeof o === 'string') return { value: o };
          if (o && typeof o === 'object') {
            const oo = o as Record<string, unknown>;
            const value = str(pick(oo, 'value', 'code'));
            if (!value) return null;
            const label = pick(oo, 'label_i18n', 'labelI18n', 'label');
            return { value, label: label && typeof label === 'object' ? i18n(label) : str(label) || undefined };
          }
          return null;
        })
        .filter((o): o is FormFieldOption => o !== null)
    : [];
  const rules = pick(r, 'validation_rules', 'validationRules');
  return {
    id,
    formCode,
    fieldCode,
    labelI18n: i18n(pick(r, 'label_i18n', 'labelI18n')),
    fieldType: str(pick(r, 'field_type', 'fieldType'), 'text'),
    isRequired: bool(pick(r, 'is_required', 'isRequired'), false),
    isActive: bool(pick(r, 'is_active', 'isActive'), true),
    validationRules:
      rules && typeof rules === 'object' && !Array.isArray(rules)
        ? (rules as Record<string, unknown>)
        : {},
    options,
    displayOrder: num(pick(r, 'display_order', 'displayOrder')),
    createdAt: str(pick(r, 'created_at', 'createdAt')) || undefined,
    updatedAt: str(pick(r, 'updated_at', 'updatedAt')) || undefined,
  };
}

export function normalizeNotificationTemplate(row: unknown): NotificationTemplate | null {
  const r = row as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const code = str(pick(r, 'code'));
  const locale = str(pick(r, 'locale'), 'fr');
  if (!code) return null;
  return {
    code,
    locale,
    title: str(pick(r, 'title')),
    body: str(pick(r, 'body')),
  };
}

/** Normalize a raw list payload into typed rows. */
export function toCatalogList<T>(
  res: unknown,
  normalize: (row: unknown) => T | null,
  managed: boolean,
): CatalogList<T> {
  const rows = unwrapRows<unknown>(res)
    .map(normalize)
    .filter((r): r is T => r !== null);
  return { rows, managed };
}
