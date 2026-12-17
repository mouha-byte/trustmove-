/**
 * Admin catalog services — Réglages CRUD domains.
 *
 * Every domain targets the documented `/admin/*` contract first. While those
 * endpoints are still being deployed, `list()` falls back to the public
 * read-only `/reference/*` endpoints and reports `managed: false` so the UI
 * can render real data in read-only mode instead of simulating CRUD.
 * Mutations always call the admin endpoints — a missing endpoint surfaces as
 * a real API error, never a fake success.
 */

import { api, invalidateGetCache } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { extractStatusCode } from '../api/errors';
import {
  normalizeDocumentType,
  normalizeFormField,
  normalizeLocation,
  normalizeNotificationTemplate,
  normalizeRegion,
  normalizeServiceType,
  toCatalogList,
} from '../lib/adminCatalog';
import type {
  CatalogList,
  DocumentTypeAdmin,
  DocumentTypeInput,
  FormFieldDefinition,
  FormFieldInput,
  Location,
  LocationInput,
  NotificationTemplate,
  NotificationTemplateInput,
  Region,
  RegionInput,
  ServiceType,
  ServiceTypeInput,
} from '../types/admin';

function isNotFound(e: unknown): boolean {
  return extractStatusCode(e) === 404;
}

/** Try the admin list endpoint; on 404 fall back to the public reference list. */
async function listWithFallback<T>(
  adminUrl: string,
  referenceUrl: string | null,
  normalize: (row: unknown) => T | null,
  config?: { params?: Record<string, unknown> },
): Promise<CatalogList<T>> {
  try {
    const res = await api.get<unknown>(adminUrl, config);
    return toCatalogList(res, normalize, true);
  } catch (e) {
    if (referenceUrl && isNotFound(e)) {
      const res = await api.get<unknown>(referenceUrl, config);
      return toCatalogList(res, normalize, false);
    }
    throw e;
  }
}

function invalidateCatalog(): void {
  invalidateGetCache(/^(admin|reference)\//);
}

// ---------- Service types ----------

export const serviceTypesAdmin = {
  async list(): Promise<CatalogList<ServiceType>> {
    return listWithFallback(
      ENDPOINTS.admin.serviceTypes,
      ENDPOINTS.reference.serviceTypes,
      normalizeServiceType,
    );
  },
  async get(id: number): Promise<ServiceType | null> {
    const res = await api.get<unknown>(ENDPOINTS.admin.serviceType(id));
    return normalizeServiceType(res);
  },
  async create(input: ServiceTypeInput): Promise<unknown> {
    const res = await api.post(ENDPOINTS.admin.serviceTypes, input);
    invalidateCatalog();
    return res;
  },
  async update(id: string | number, input: ServiceTypeInput): Promise<unknown> {
    const res = await api.patch(ENDPOINTS.admin.serviceType(id), input);
    invalidateCatalog();
    return res;
  },
  async remove(id: string | number): Promise<unknown> {
    const res = await api.delete(ENDPOINTS.admin.serviceType(id));
    invalidateCatalog();
    return res;
  },
};

// ---------- Regions ----------

export const regionsAdmin = {
  async list(): Promise<CatalogList<Region>> {
    return listWithFallback(
      ENDPOINTS.admin.regions,
      ENDPOINTS.reference.regions,
      normalizeRegion,
    );
  },
  async get(id: number): Promise<Region | null> {
    const res = await api.get<unknown>(ENDPOINTS.admin.region(id));
    return normalizeRegion(res);
  },
  async create(input: RegionInput): Promise<unknown> {
    const res = await api.post(ENDPOINTS.admin.regions, input);
    invalidateCatalog();
    return res;
  },
  async update(id: string | number, input: RegionInput): Promise<unknown> {
    const res = await api.patch(ENDPOINTS.admin.region(id), input);
    invalidateCatalog();
    return res;
  },
  async remove(id: string | number): Promise<unknown> {
    const res = await api.delete(ENDPOINTS.admin.region(id));
    invalidateCatalog();
    return res;
  },
};

// ---------- Locations ----------

export const locationsAdmin = {
  async list(regionId?: number): Promise<CatalogList<Location>> {
    const params = regionId ? { regionId } : undefined;
    return listWithFallback(
      ENDPOINTS.admin.locations,
      ENDPOINTS.reference.locations,
      normalizeLocation,
      params ? { params } : undefined,
    );
  },
  async get(id: number): Promise<Location | null> {
    const res = await api.get<unknown>(ENDPOINTS.admin.location(id));
    return normalizeLocation(res);
  },
  async create(input: LocationInput): Promise<unknown> {
    const res = await api.post(ENDPOINTS.admin.locations, input);
    invalidateCatalog();
    return res;
  },
  async update(id: string | number, input: LocationInput): Promise<unknown> {
    const res = await api.patch(ENDPOINTS.admin.location(id), input);
    invalidateCatalog();
    return res;
  },
  async remove(id: string | number): Promise<unknown> {
    const res = await api.delete(ENDPOINTS.admin.location(id));
    invalidateCatalog();
    return res;
  },
};

// ---------- Document types ----------

export const documentTypesAdmin = {
  async list(): Promise<CatalogList<DocumentTypeAdmin>> {
    return listWithFallback(
      ENDPOINTS.admin.documentTypes,
      ENDPOINTS.reference.documentTypes,
      normalizeDocumentType,
    );
  },
  async get(id: number): Promise<DocumentTypeAdmin | null> {
    const res = await api.get<unknown>(ENDPOINTS.admin.documentType(id));
    return normalizeDocumentType(res);
  },
  async create(input: DocumentTypeInput): Promise<unknown> {
    const res = await api.post(ENDPOINTS.admin.documentTypes, input);
    invalidateCatalog();
    return res;
  },
  async update(id: string | number, input: DocumentTypeInput): Promise<unknown> {
    const res = await api.patch(ENDPOINTS.admin.documentType(id), input);
    invalidateCatalog();
    return res;
  },
  async remove(id: string | number): Promise<unknown> {
    const res = await api.delete(ENDPOINTS.admin.documentType(id));
    invalidateCatalog();
    return res;
  },
};

// ---------- Form fields ----------
// No public reference endpoint exists for form_field_definitions — a missing
// admin API surfaces as an explicit error state instead of fake data.

export const formFieldsAdmin = {
  async list(): Promise<CatalogList<FormFieldDefinition>> {
    const res = await api.get<unknown>(ENDPOINTS.admin.formFields);
    return toCatalogList(res, normalizeFormField, true);
  },
  async get(id: string): Promise<FormFieldDefinition | null> {
    const res = await api.get<unknown>(ENDPOINTS.admin.formField(id));
    return normalizeFormField(res);
  },
  async create(input: FormFieldInput): Promise<unknown> {
    const res = await api.post(ENDPOINTS.admin.formFields, input);
    invalidateCatalog();
    return res;
  },
  async update(id: string | number, input: FormFieldInput): Promise<unknown> {
    const res = await api.patch(ENDPOINTS.admin.formField(String(id)), input);
    invalidateCatalog();
    return res;
  },
  async remove(id: string | number): Promise<unknown> {
    const res = await api.delete(ENDPOINTS.admin.formField(String(id)));
    invalidateCatalog();
    return res;
  },
};

// ---------- Notification templates ----------
// Backend table has only (code, locale, title, body) — no channel/event/active.

export const notificationTemplatesAdmin = {
  async list(code?: string): Promise<CatalogList<NotificationTemplate>> {
    const params = code ? { code } : undefined;
    return listWithFallback(
      ENDPOINTS.admin.notificationTemplates,
      ENDPOINTS.reference.notificationTemplates,
      normalizeNotificationTemplate,
      params ? { params } : undefined,
    );
  },
  async get(code: string, locale: string): Promise<NotificationTemplate | null> {
    const res = await api.get<unknown>(
      `${ENDPOINTS.admin.notificationTemplates}/${encodeURIComponent(code)}`,
      { params: { locale } },
    );
    return normalizeNotificationTemplate(res);
  },
  async create(input: NotificationTemplateInput): Promise<unknown> {
    const res = await api.post(ENDPOINTS.admin.notificationTemplates, input);
    invalidateCatalog();
    return res;
  },
  // Composite PK is (code, locale). `key` is the "code|locale" pair produced
  // by the list rows; the code goes in the path, locale travels as a query.
  async update(key: string | number, input: NotificationTemplateInput): Promise<unknown> {
    const [code, locale] = String(key).split('|');
    const res = await api.patch(
      `${ENDPOINTS.admin.notificationTemplates}/${encodeURIComponent(code)}`,
      input,
      { params: { locale } },
    );
    invalidateCatalog();
    return res;
  },
  async remove(key: string | number): Promise<unknown> {
    const [code, locale] = String(key).split('|');
    const res = await api.delete(
      `${ENDPOINTS.admin.notificationTemplates}/${encodeURIComponent(code)}`,
      { params: { locale } },
    );
    invalidateCatalog();
    return res;
  },
};
