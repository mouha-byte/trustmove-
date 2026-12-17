import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import { AppCacheService } from '../../database/app-cache.service.js';
import * as path from 'path';
import * as crypto from 'crypto';
import sharp from 'sharp';
import { ADMIN_ROLES, USER_ROLES } from '../../common/auth/roles.js';
import {
  collectDocumentTypeIds,
  loadDocumentTypes,
  toDocumentList,
} from './document.mapper.js';
import { DocumentAccessService } from './document-access.service.js';
import { maxUploadFileSizeBytes } from './upload-limits.js';
const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const ALLOWED_MIMES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];
const MAX_DIMENSION = 2000;
const VERIFIED_STATUSES = ['validated', 'approved'];

const REQUEST_TYPE_MAP: Record<string, string> = {
  TRANSIT: 'customs',
};

/**
 * Physical tables that actually exist in the Supabase schema. There is no
 * generic `documents` or `user_documents` table — every upload is routed to
 * the table matching its business context, and the context must be
 * derivable from validated request data plus the authenticated user's role.
 */
type DocumentTable =
  | 'request_documents'
  | 'provider_documents'
  | 'offer_documents'
  | 'user_documents';

type DocumentContext =
  | { type: 'independent' }
  | { type: 'request'; requestId: string; requestType?: string }
  | { type: 'provider'; providerProfileId?: string }
  | { type: 'offer'; offerId: string }
  | { type: 'execution'; executionFileId: string };

interface UploadOptions {
  file: Express.Multer.File;
  category: string;
  userId: string;
  userRole?: string;
  context: DocumentContext;
}

@Injectable()
export class DocumentsService {
  constructor(
    private supabase: SupabaseService,
    private access: DocumentAccessService,
    // Optional: unit tests construct the service without the Redis module.
    @Optional() private appCache?: AppCacheService,
  ) {}

  /**
   * Provider documents are embedded in the cached /users/me payload, so any
   * upload/verify/delete must drop that user's profile cache (and the
   * per-type requirements cache). Best-effort: cache failures never break
   * the document operation.
   */
  private async invalidateProviderUserCache(
    providerProfileId?: string | null,
  ): Promise<void> {
    if (!providerProfileId || !this.appCache) return;
    try {
      const profile = await this.supabase.findProviderProfileRecordById(
        providerProfileId,
      );
      if (profile?.user_id) {
        await this.appCache.invalidateProviderDocuments(
          profile.user_id,
          providerProfileId,
        );
      }
    } catch {
      // Invalidation is best-effort; the profile TTL bounds staleness.
    }
  }

  private maxFileSize(): number {
    return maxUploadFileSizeBytes();
  }

  private validateFile(file: Express.Multer.File): void {
    if (!ALLOWED_MIMES.includes(file.mimetype)) {
      throw new BadRequestException(
        `Type de fichier non supporté: ${file.mimetype}`,
      );
    }
    if (file.size > this.maxFileSize()) {
      throw new BadRequestException('Fichier trop volumineux');
    }

    // Magic-byte validation
    const header = file.buffer.slice(0, 4);
    const isPdf = header[0] === 0x25 && header[1] === 0x50;
    const isJpeg = header[0] === 0xff && header[1] === 0xd8;
    const isPng =
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47;

    if (file.mimetype === 'application/pdf' && !isPdf) {
      throw new BadRequestException('Signature de fichier PDF invalide');
    }
    if (
      (file.mimetype === 'image/jpeg' || file.mimetype === 'image/jpg') &&
      !isJpeg
    ) {
      throw new BadRequestException('Signature de fichier JPEG invalide');
    }
    if (file.mimetype === 'image/png' && !isPng) {
      throw new BadRequestException('Signature de fichier PNG invalide');
    }
  }

  /** Compress images with sharp; PDFs and docs pass through unchanged. */
  private async compress(
    file: Express.Multer.File,
  ): Promise<{ buffer: Buffer; mimeType: string; extension: string }> {
    if (!IMAGE_MIMES.includes(file.mimetype)) {
      return {
        buffer: file.buffer,
        mimeType: file.mimetype,
        extension: path.extname(file.originalname).toLowerCase() || '.bin',
      };
    }

    try {
      const image = sharp(file.buffer).rotate(); // auto-orient
      const meta = await image.metadata();
      const needsResize =
        (meta.width ?? 0) > MAX_DIMENSION || (meta.height ?? 0) > MAX_DIMENSION;

      let pipeline = image;
      if (needsResize) {
        pipeline = pipeline.resize(MAX_DIMENSION, MAX_DIMENSION, {
          fit: 'inside',
          withoutEnlargement: true,
        });
      }

      if (file.mimetype === 'image/png') {
        const buffer = await pipeline.png({ compressionLevel: 9 }).toBuffer();
        return { buffer, mimeType: 'image/png', extension: '.png' };
      }
      if (file.mimetype === 'image/webp') {
        const buffer = await pipeline.webp({ quality: 82 }).toBuffer();
        return { buffer, mimeType: 'image/webp', extension: '.webp' };
      }
      const buffer = await pipeline
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer();
      return { buffer, mimeType: 'image/jpeg', extension: '.jpg' };
    } catch {
      // If compression fails, store the original rather than losing the upload
      return {
        buffer: file.buffer,
        mimeType: file.mimetype,
        extension: path.extname(file.originalname).toLowerCase() || '.bin',
      };
    }
  }

  private async findRequestOrThrow(requestId: string, requestType?: string) {
    const request = await this.supabase.findRequestById(requestId);
    if (!request || request.deleted_at) {
      throw new NotFoundException('Demande introuvable');
    }
    if (
      requestType &&
      REQUEST_TYPE_MAP[requestType] &&
      request.request_type !== REQUEST_TYPE_MAP[requestType]
    ) {
      throw new NotFoundException('Demande introuvable');
    }
    return request;
  }

  /**
   * Only the request owner, an admin, or the provider whose offer was selected
   * on the request may attach documents to it. Prevents attaching files to
   * another user's request.
   */
  private async ensureCanAttachToRequest(
    request: any,
    userId: string,
    userRole?: string,
  ): Promise<void> {
    if (!(await this.access.canAttachToRequest(request, userId, userRole))) {
      throw new ForbiddenException('Accès non autorisé');
    }
  }

  /** Best-effort storage cleanup; never masks the original error. */
  private async safeDeleteFile(storagePath: string): Promise<void> {
    try {
      await this.supabase.deleteFile(
        this.supabase.getStorageBucket(),
        storagePath,
      );
    } catch {
      // ignore cleanup failures
    }
  }

  /**
   * Normalize persisted document rows for API consumers. Delegates to the
   * shared mapper (document.mapper.ts) so upload, list, verify and admin
   * endpoints all emit the same contract — including documentType/category
   * resolved from document_types and latest-version markers for
   * provider_documents.
   */
  private async enrichDocuments(docs: any[]) {
    const types = await loadDocumentTypes(
      this.supabase,
      collectDocumentTypeIds(docs ?? []),
    );
    return toDocumentList(docs ?? [], types);
  }

  private async enrichDocument(doc: any) {
    const [mapped] = await this.enrichDocuments([doc]);
    return mapped;
  }

  // ============================================
  // UPLOAD
  // ============================================

  /**
   * Resolve the provider profile a professional document belongs to.
   * `providerProfileId` may be omitted: it is then resolved from the
   * authenticated user (provider_profiles.user_id). Ownership or
   * organization membership is verified before returning.
   */
  private async resolveProviderProfile(
    options: UploadOptions,
    explicitProfileId?: string,
  ): Promise<string> {
    if (explicitProfileId) {
      const profile = await this.supabase.findProviderProfileById(
        explicitProfileId,
      );
      if (!profile) {
        throw new NotFoundException('Profil professionnel introuvable');
      }
      if (
        profile.user_id !== options.userId &&
        !this.access.isAdmin(options.userRole)
      ) {
        const isOrgMember = await this.access.isOrgMember(
          options.userId,
          profile.organization_id,
        );
        if (!isOrgMember) {
          throw new ForbiddenException(
            'Accès non autorisé au profil professionnel',
          );
        }
      }
      return explicitProfileId;
    }

    const profileId = await this.supabase.findProviderProfileIdByUserId(
      options.userId,
    );
    if (!profileId) {
      throw new NotFoundException('Profil professionnel introuvable');
    }
    return profileId;
  }

  /**
   * document_types.code → id. For provider documents the type is mandatory
   * (provider_documents.document_type_id is NOT NULL), so unknown or
   * request-scoped categories fall back to the generic 'other' type.
   */
  private async resolveDocumentTypeId(
    category: string,
    appliesTo?: 'provider' | 'request',
  ): Promise<number | null> {
    const docType = await this.supabase.findDocumentTypeByCode(category);
    if (!docType) return null;
    if (!appliesTo) return docType.id;
    // applies_to is TEXT[] in migration 014 but stored as plain text in the
    // current production schema — accept both shapes.
    const raw = docType.applies_to;
    const applies = (Array.isArray(raw) ? raw : [raw])
      .map((v) => String(v ?? '').toLowerCase());
    if (applies.includes(appliesTo) || applies.includes('any')) {
      return docType.id;
    }
    return null;
  }

  private async resolveProviderDocumentTypeId(
    category: string,
  ): Promise<number> {
    const direct = await this.resolveDocumentTypeId(category, 'provider');
    if (direct != null) return direct;
    const fallback = await this.supabase.findDocumentTypeByCode('other');
    if (fallback) return fallback.id;
    throw new BadRequestException('Type de document inconnu');
  }

  private async insertDocument(
    table: DocumentTable,
    row: Record<string, any>,
  ): Promise<any> {
    switch (table) {
      case 'request_documents':
        return this.supabase.createRequestDocument(row);
      case 'provider_documents':
        return this.supabase.createProviderDocument(row);
      case 'offer_documents':
        return this.supabase.createOfferDocument(row);
      case 'user_documents':
        return this.supabase.createUserDocument(row);
    }
  }

  private async deleteDocumentRow(
    table: DocumentTable,
    id: string,
  ): Promise<void> {
    switch (table) {
      case 'request_documents':
        return this.supabase.deleteRequestDocument(id);
      case 'provider_documents':
        return this.supabase.deleteProviderDocument(id);
      case 'offer_documents':
        return this.supabase.deleteOfferDocument(id);
      case 'user_documents':
        // Staged documents are soft-deleted via deleted_at; hard delete is
        // only used for request/provider/offer rows.
        return this.supabase.softDeleteUserDocument(id);
    }
  }

  /**
   * Unified upload entry point. Routes the file to the physical table that
   * matches the business context, after validating ownership/permissions.
   * Storage upload happens before the DB insert; a failed insert triggers
   * best-effort storage cleanup so no orphaned objects are left behind.
   */
  async uploadDocument(options: UploadOptions) {
    this.validateFile(options.file);

    const context = options.context;
    let table: DocumentTable;
    let storageSegments: string[];
    let row: Record<string, any>;

    switch (context.type) {
      case 'request': {
        const request = await this.findRequestOrThrow(
          context.requestId,
          context.requestType,
        );
        await this.ensureCanAttachToRequest(
          request,
          options.userId,
          options.userRole,
        );
        table = 'request_documents';
        storageSegments = [
          options.userId,
          context.requestType ?? 'misc',
          context.requestId,
          options.category,
        ];
        row = {
          request_id: context.requestId,
          uploaded_by: options.userId,
          description: options.category,
          document_type_id: await this.resolveDocumentTypeId(
            options.category,
            'request',
          ),
        };
        break;
      }

      case 'provider': {
        // Without an explicit id only a professional may resolve their own
        // profile; other roles have no provider context to act on.
        if (
          !context.providerProfileId &&
          options.userRole !== USER_ROLES.TRANSITAIRE
        ) {
          throw new ForbiddenException('Accès non autorisé');
        }
        const profileId = await this.resolveProviderProfile(
          options,
          context.providerProfileId,
        );
        table = 'provider_documents';
        storageSegments = [options.userId, 'providers', profileId];
        row = {
          provider_profile_id: profileId,
          document_type_id: await this.resolveProviderDocumentTypeId(
            options.category,
          ),
          verification_status: 'pending',
        };
        break;
      }

      case 'offer': {
        const offer = await this.supabase.findOfferRecordById(context.offerId);
        if (!offer) throw new NotFoundException('Offre introuvable');

        // Only the offering provider, the request owner or an admin may attach.
        if (
          !(await this.access.isOfferParty(
            offer,
            options.userId,
            options.userRole,
          ))
        ) {
          throw new ForbiddenException('Accès non autorisé');
        }

        table = 'offer_documents';
        storageSegments = [
          options.userId,
          'offers',
          context.offerId,
          options.category,
        ];
        row = { offer_id: context.offerId };
        break;
      }

      case 'independent': {
        // A professional uploading without an explicit context is uploading
        // registration/verification documents → provider_documents (the
        // profile is resolved server-side from the authenticated user).
        // A CLIENT uploading without a requestId is staging request
        // documents before the transit request exists → user_documents;
        // they are copied into request_documents on request creation
        // (CreateTransitDto.documentIds → TransitsService.attachStagedDocuments).
        if (options.userRole === USER_ROLES.TRANSITAIRE) {
          const profileId = await this.resolveProviderProfile(options);
          table = 'provider_documents';
          storageSegments = [options.userId, 'providers', profileId];
          row = {
            provider_profile_id: profileId,
            document_type_id: await this.resolveProviderDocumentTypeId(
              options.category,
            ),
            verification_status: 'pending',
          };
        } else if (options.userRole === USER_ROLES.CLIENT) {
          table = 'user_documents';
          storageSegments = [options.userId, 'misc', 'none', options.category];
          // user_documents has no document_type_id column — the category
          // code is preserved in description and resolved when the document
          // is attached to a request.
          row = {
            uploaded_by: options.userId,
            description: options.category,
          };
        } else {
          throw new BadRequestException(
            'Contexte de document requis : requestId, offerId ou providerProfileId doit être fourni',
          );
        }
        break;
      }

      case 'execution':
        // No execution-scoped document table exists in the schema.
        throw new BadRequestException(
          'Le contexte de document "execution" n\'est pas supporté',
        );
    }

    // Store the file, then persist metadata. A DB failure removes the
    // uploaded object so storage and database stay consistent.
    const stored = await this.storeFile(options.file, storageSegments);
    const document = {
      file_name: options.file.originalname,
      file_path: stored.path,
      mime_type: stored.mimeType,
      file_size: stored.size,
      ...row,
    };

    try {
      const doc = await this.insertDocument(table, document);
      if (table === 'provider_documents') {
        await this.invalidateProviderUserCache(row.provider_profile_id);
      }
      return this.enrichDocument({ ...doc, context: table });
    } catch (err) {
      await this.safeDeleteFile(stored.path);
      throw err;
    }
  }

  private async storeFile(
    file: Express.Multer.File,
    segments: string[],
  ): Promise<{ path: string; mimeType: string; size: number }> {
    const compressed = await this.compress(file);
    const objectName = `${crypto.randomUUID()}${compressed.extension}`;
    const storagePath = [...segments, objectName].join('/');
    const upload = await this.supabase.uploadFile(
      this.supabase.getStorageBucket(),
      storagePath,
      compressed.buffer,
      compressed.mimeType,
    );
    if (!upload) {
      throw new BadRequestException("Échec de l'upload vers le stockage");
    }
    return {
      path: storagePath,
      mimeType: compressed.mimeType,
      size: compressed.buffer.length,
    };
  }

  // ============================================
  // LOOKUP / ACCESS CONTROL
  // ============================================

  /**
   * Resolve a document id to its physical row. Document ids are UUIDs and
   * are only unique per table, so all three tables are probed; the first hit
   * wins (ids are generated server-side and never collide in practice).
   */
  private async findDocumentRecord(
    id: string,
  ): Promise<{ doc: any; table: DocumentTable } | null> {
    const [requestDoc, providerDoc, offerDoc, userDoc] = await Promise.all([
      this.supabase.findRequestDocumentById(id),
      this.supabase.findProviderDocumentById(id),
      this.supabase.findOfferDocumentById(id),
      this.supabase.findUserDocumentById(id).catch(() => null),
    ]);
    if (requestDoc) return { doc: requestDoc, table: 'request_documents' };
    if (providerDoc) return { doc: providerDoc, table: 'provider_documents' };
    if (offerDoc) return { doc: offerDoc, table: 'offer_documents' };
    // Soft-deleted staged documents are invisible.
    if (userDoc && !userDoc.deleted_at) {
      return { doc: userDoc, table: 'user_documents' };
    }
    return null;
  }

  private async isSelectedProviderOnRequest(
    request: any,
    userId: string,
    userRole?: string,
  ): Promise<boolean> {
    return this.access.isSelectedProviderOnRequest(request, userId, userRole);
  }

  /** Row-level authorization: who may read a document's metadata/file. */
  private async ensureDocumentAccess(
    doc: any,
    table: DocumentTable,
    userId: string,
    userRole: string,
  ) {
    if (this.access.isAdmin(userRole)) return;

    switch (table) {
      case 'request_documents': {
        if (doc.uploaded_by === userId) return;
        const request = await this.supabase.findRequestById(doc.request_id);
        if (
          await this.access.canAccessRequestDocument(
            doc,
            request,
            userId,
            userRole,
          )
        ) {
          return;
        }
        break;
      }

      case 'provider_documents': {
        const profile = await this.supabase.findProviderProfileById(
          doc.provider_profile_id,
        );
        if (await this.access.canAccessProviderProfile(profile, userId, userRole)) {
          return;
        }
        break;
      }

      case 'offer_documents': {
        const offer = await this.supabase.findOfferRecordById(doc.offer_id);
        if (
          offer &&
          (await this.access.isOfferParty(offer, userId, userRole, {
            providerAnyRole: true,
          }))
        ) {
          return;
        }
        break;
      }

      case 'user_documents': {
        // Pre-request staging documents: only the uploader (or an admin).
        if (doc.uploaded_by === userId) return;
        break;
      }
    }

    throw new ForbiddenException('Accès non autorisé');
  }

  // ============================================
  // QUERIES
  // ============================================

  async findByRequest(
    requestType: string,
    requestId: string,
    userId: string,
    userRole: string,
  ) {
    const request = await this.findRequestOrThrow(requestId, requestType);
    if (userRole === USER_ROLES.CLIENT && request.client_id !== userId) {
      throw new ForbiddenException('Accès non autorisé');
    }
    // Also allow selected provider to view
    if (userRole === USER_ROLES.TRANSITAIRE) {
      const allowed = await this.isSelectedProviderOnRequest(
        request,
        userId,
        userRole,
      );
      if (!allowed && request.client_id !== userId) {
        throw new ForbiddenException('Accès non autorisé');
      }
    }
    return this.enrichDocuments(
      await this.supabase.findRequestDocuments(requestId),
    );
  }

  async findByProvider(
    providerProfileId: string | undefined,
    userId: string,
    userRole: string,
  ) {
    // When no id is supplied, resolve the authenticated professional's own
    // profile server-side — the client never has to know the internal id.
    if (!providerProfileId) {
      if (userRole !== USER_ROLES.TRANSITAIRE) {
        throw new ForbiddenException('Accès non autorisé');
      }
      providerProfileId =
        (await this.supabase.findProviderProfileIdByUserId(userId)) ??
        undefined;
      if (!providerProfileId) {
        throw new NotFoundException('Profil professionnel introuvable');
      }
    }

    // Verify access
    const providerProfile = await this.supabase.findProviderProfileById(providerProfileId);
    if (!providerProfile) throw new NotFoundException('Profil professionnel introuvable');

    if (!(await this.access.canAccessProviderProfile(providerProfile, userId, userRole))) {
      throw new ForbiddenException('Accès non autorisé');
    }

    return this.enrichDocuments(
      await this.supabase.findProviderDocuments(providerProfileId),
    );
  }

  async findByOffer(offerId: string, userId: string, userRole: string) {
    const offer = await this.supabase.findOfferRecordById(offerId);
    if (!offer) throw new NotFoundException('Offre introuvable');

    if (!(await this.access.isOfferParty(offer, userId, userRole))) {
      throw new ForbiddenException('Accès non autorisé');
    }

    return this.enrichDocuments(await this.supabase.findOfferDocuments(offerId));
  }

  /**
   * Pre-request staged documents (user_documents) owned by the caller.
   * The category code is stored in `description` (the table has no
   * document_type_id column); it is resolved against document_types so the
   * response matches the shared document contract.
   */
  async findIndependent(userId: string) {
    const docs = await this.supabase.findUserDocumentsByUserId(userId);
    if (!docs.length) return [];
    const types = await this.supabase
      .findAllDocumentTypes()
      .catch(() => [] as any[]);
    const typeByCode = new Map<string, any>(
      (types as any[]).map((t) => [t.code, t]),
    );
    const typesById = new Map<number, any>();
    const enriched = docs.map((d: any) => {
      const dt = d.description ? typeByCode.get(d.description) : null;
      if (dt?.id != null) typesById.set(Number(dt.id), dt);
      return { ...d, document_type_id: dt?.id ?? null };
    });
    return toDocumentList(enriched, typesById);
  }

  async findByExecutionFile(executionFileId: string, userId: string, userRole: string) {
    // No execution-scoped document table exists in the schema; keep the
    // access check so callers still get 404/403 semantics, then return empty.
    const executionFile = await this.supabase.findExecutionFileById(executionFileId);
    if (!executionFile) throw new NotFoundException('Dossier d\'exécution introuvable');

    const isClient = executionFile.client_id === userId;
    let isProvider = false;
    if (!isClient && userRole === USER_ROLES.TRANSITAIRE) {
      const profileId = await this.supabase.findProviderProfileIdByUserId(userId);
      isProvider = executionFile.provider_profile_id === profileId;
    }
    if (!isClient && !isProvider && !ADMIN_ROLES.includes(userRole)) {
      throw new ForbiddenException('Accès non autorisé');
    }

    return [];
  }

  async findOne(id: string, userId: string, userRole: string) {
    const record = await this.findDocumentRecord(id);
    if (!record) {
      throw new NotFoundException('Document introuvable');
    }
    await this.ensureDocumentAccess(record.doc, record.table, userId, userRole);
    return this.enrichDocument({ ...record.doc, context: record.table });
  }

  async download(id: string, userId: string, userRole: string) {
    const doc = await this.findOne(id, userId, userRole);
    if (!doc.file_path) {
      throw new NotFoundException('Document sans fichier associé');
    }

    const signedUrl = await this.supabase.createSignedUrl(
      this.supabase.getStorageBucket(),
      doc.file_path,
      300,
    );
    if (!signedUrl) {
      throw new NotFoundException('Fichier introuvable dans le stockage');
    }

    await this.supabase.createAuditLog({
      actorId: userId,
      action: 'DOCUMENT_DOWNLOAD',
      entity: 'Document',
      entityId: doc.id,
      afterData: { fileName: doc.file_name, description: doc.description },
    });

    return {
      url: signedUrl,
      fileName: doc.file_name,
      mimeType: doc.mime_type,
      expiresIn: 300,
    };
  }

  async remove(id: string, userId: string, userRole: string) {
    const record = await this.findDocumentRecord(id);
    if (!record) {
      throw new NotFoundException('Document introuvable');
    }
    const { doc, table } = record;
    await this.ensureDocumentAccess(doc, table, userId, userRole);
    await this.ensureCanDelete(doc, table, userId, userRole);

    if (doc.file_path) {
      await this.supabase.deleteFile(this.supabase.getStorageBucket(), doc.file_path);
    }
    await this.deleteDocumentRow(table, id);
    if (table === 'provider_documents') {
      await this.invalidateProviderUserCache(doc.provider_profile_id);
    }
    await this.supabase.createAuditLog({
      actorId: userId,
      action: 'DOCUMENT_DELETED',
      entity: 'Document',
      entityId: id,
      afterData: { fileName: doc.file_name, description: doc.description },
    });
    return { deleted: true };
  }

  /**
   * Delete is stricter than read: only the uploader, the owning client /
   * provider profile / offer party, or an admin. A provider document that
   * has already been verified can only be removed by an admin so a provider
   * cannot silently drop approved credentials.
   */
  private async ensureCanDelete(
    doc: any,
    table: DocumentTable,
    userId: string,
    userRole: string,
  ) {
    if (this.access.isAdmin(userRole)) return;

    switch (table) {
      case 'request_documents': {
        if (doc.uploaded_by === userId) return;
        const request = await this.supabase.findRequestById(doc.request_id);
        if (request?.client_id === userId) return;
        break;
      }
      case 'provider_documents': {
        const status = String(doc.verification_status ?? '').toLowerCase();
        if (VERIFIED_STATUSES.includes(status)) {
          throw new ForbiddenException(
            'Un document vérifié ne peut être supprimé que par un administrateur',
          );
        }
        const profile = await this.supabase.findProviderProfileById(
          doc.provider_profile_id,
        );
        if (await this.access.canAccessProviderProfile(profile, userId, userRole)) {
          return;
        }
        break;
      }
      case 'offer_documents': {
        const offer = await this.supabase.findOfferRecordById(doc.offer_id);
        if (
          offer &&
          (await this.access.isOfferParty(offer, userId, userRole, {
            providerAnyRole: true,
          }))
        ) {
          return;
        }
        break;
      }
      case 'user_documents': {
        if (doc.uploaded_by === userId) return;
        break;
      }
    }

    throw new ForbiddenException('Suppression non autorisée');
  }

  // ============================================
  // VERIFICATION WORKFLOW (provider_documents only)
  // ============================================

  async verifyDocument(
    id: string,
    status: 'approved' | 'rejected' | 'expired' | 'pending',
    reason: string | null,
    adminId: string,
    adminRole: string,
  ) {
    if (!this.access.isAdmin(adminRole)) {
      throw new ForbiddenException('Seuls les administrateurs peuvent vérifier les documents');
    }
    // A rejection without a reason is not actionable for the provider and
    // leaves no audit trail of why the document failed review.
    if (status === 'rejected' && !reason?.trim()) {
      throw new BadRequestException(
        'Un motif de rejet est requis pour rejeter un document',
      );
    }

    const doc = await this.supabase.findProviderDocumentById(id);
    if (!doc) {
      throw new NotFoundException('Document introuvable');
    }
    if (!doc.provider_profile_id) {
      throw new BadRequestException('Seuls les documents professionnels peuvent être vérifiés');
    }

    const updated = await this.supabase.updateProviderDocument(id, {
      verification_status: status,
      verification_reason: reason,
      reviewed_by: adminId,
      reviewed_at: new Date().toISOString(),
    });
    // update() returns the matched rows as an array.
    const row = Array.isArray(updated) ? updated[0] : updated;
    await this.invalidateProviderUserCache(doc.provider_profile_id);

    await this.supabase.createAuditLog({
      actorId: adminId,
      action: `DOCUMENT_VERIFIED_${status.toUpperCase()}`,
      entity: 'Document',
      entityId: id,
      afterData: { verificationStatus: status, reason },
    });

    return this.enrichDocument({ ...(row ?? doc), context: 'provider_documents' });
  }

  async getPendingVerificationDocuments(providerProfileId?: string) {
    return this.enrichDocuments(
      await this.supabase.findProviderDocumentsByVerification(
        'pending',
        providerProfileId,
      ),
    );
  }
}
