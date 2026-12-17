import { useEffect, useRef, useState } from 'react';
import { Upload, Download, File, AlertCircle, X, Loader2, Eye } from 'lucide-react';
import {
  PageHead,
  Badge,
  useToast,
} from '../components/ui';
import { fmtDate, fmtSize } from '../lib/derive';
import { userService } from '../services/user.service';
import { documentService } from '../services/document.service';
import { referenceService, type ReferenceDocumentType } from '../services/reference.service';
import type { DocumentResponse } from '../api/api.types';
import {
  PROVIDER_DOCUMENT_CATEGORIES,
  DOCUMENT_STATUS_LABELS,
  getDocumentCategoryLabel,
  getDocumentStatus,
  isRequiredDocumentCategory,
  isPreviewableMimeType,
  normalizeDocumentResponse,
  providerDocumentSlotsFromTypes,
  selectLatestDocuments,
  type DocumentStatus,
  type ProviderDocumentSlot,
} from '../lib/documents';
import { fetchAuthorizedDocumentBlob, triggerBlobDownload, triggerUrlDownload } from '../lib/documentFile';
import { DocumentPreview } from '../components/DocumentPreview';
import { Modal } from '../components/ui';

function getProviderDocuments(providerProfile: any): DocumentResponse[] {
  const rawDocuments: unknown[] = Array.isArray(providerProfile?.documents) ? providerProfile.documents : [];
  return rawDocuments
    .map((doc: unknown) => normalizeDocumentResponse(doc))
    .filter((doc): doc is DocumentResponse => doc !== null);
}

const STATUS_TONE: Record<DocumentStatus, 'ok' | 'warn' | 'danger' | 'blue' | 'muted'> = {
  missing: 'danger',
  pending: 'warn',
  approved: 'ok',
  rejected: 'danger',
  expired: 'muted',
};

interface DocumentCardState {
  file: File | null;
  uploading: boolean;
  error: string | null;
}

export default function ProviderProfile() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<any>(null);
  // null → endpoint unavailable/failed → fall back to embedded providerProfile.documents
  const [remoteDocs, setRemoteDocs] = useState<DocumentResponse[] | null>(null);
  // null → catalog unavailable → fall back to PROVIDER_DOCUMENT_CATEGORIES
  const [docTypes, setDocTypes] = useState<ReferenceDocumentType[] | null>(null);
  const [docStates, setDocStates] = useState<Record<string, DocumentCardState>>({});
  const [previewDoc, setPreviewDoc] = useState<DocumentResponse | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    loadProfile();
    return () => { mountedRef.current = false; };
  }, []);

  const loadProfile = async () => {
    setLoading(true);
    setError(null);
    try {
      // Authoritative provider document list (GET /documents?context=provider);
      // falls back to providerProfile.documents embedded in /users/me.
      const [user, docs, types] = await Promise.all([
        userService.me(),
        documentService
          .byProvider()
          .then((rows) =>
            (Array.isArray(rows) ? rows : [])
              .map((d) => normalizeDocumentResponse(d))
              .filter((d): d is DocumentResponse => d !== null),
          )
          .catch(() => null),
        referenceService.documentTypes().catch(() => null),
      ]);
      if (mountedRef.current) {
        setProfile(user);
        setRemoteDocs(docs);
        setDocTypes(types);
      }
    } catch (e: any) {
      if (mountedRef.current) setError(e.message || 'Impossible de charger le profil.');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  const getActionLabel = (status: DocumentStatus): string => {
    switch (status) {
      case 'missing': return 'Ajouter un document';
      case 'rejected': return 'Ajouter une nouvelle version';
      default: return 'Remplacer le document';
    }
  };

  const validateFile = (file: File): string | null => {
    const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg'];
    if (!allowedTypes.includes(file.type)) {
      return 'Format non supporté. Formats acceptés : PDF, JPG, JPEG, PNG.';
    }
    const maxSize = 10 * 1024 * 1024; // 10 MB
    if (file.size > maxSize) {
      return 'Fichier trop volumineux. Taille maximale : 10 Mo.';
    }
    return null;
  };

  const handleFileSelect = (category: string, file: File) => {
    const validationError = validateFile(file);
    if (validationError) {
      setDocStates(prev => ({
        ...prev,
        [category]: { ...prev[category], file: null, error: validationError },
      }));
      return;
    }
    setDocStates(prev => ({
      ...prev,
      [category]: { ...prev[category], file, error: null },
    }));
  };

  const handleUpload = async (category: string) => {
    const state = docStates[category];
    if (!state?.file || state.uploading) return;

    setDocStates(prev => ({
      ...prev,
      [category]: { ...prev[category], uploading: true, error: null },
    }));

    try {
      await documentService.upload(state.file, { category });
      toast.show(`${getDocumentCategoryLabel(category)} déposé avec succès.`);
      setDocStates(prev => ({
        ...prev,
        [category]: { file: null, uploading: false, error: null },
      }));
      await loadProfile();
    } catch (e: any) {
      const msg = e.message || 'Échec du dépôt du document.';
      setDocStates(prev => ({
        ...prev,
        [category]: { ...prev[category], error: msg, uploading: false },
      }));
      toast.show(msg, true);
    }
  };

  const handleRemoveFile = (category: string) => {
    setDocStates(prev => ({
      ...prev,
      [category]: { file: null, uploading: false, error: null },
    }));
  };

  const handleView = async (doc: DocumentResponse) => {
    setPreviewDoc(doc);
  };

  const handleDownload = async (doc: DocumentResponse) => {
    try {
      const { download, blob } = await fetchAuthorizedDocumentBlob(doc.id);
      const fileName = download.fileName || doc.originalName;
      if (blob) {
        triggerBlobDownload(blob, fileName, blob.type || download.mimeType || doc.mimeType);
      } else {
        triggerUrlDownload(download.url, fileName);
      }
      toast.show('Téléchargement démarré.');
    } catch (e: any) {
      const msg = e.message || 'Échec du téléchargement.';
      toast.show(msg, true);
    }
  };

  if (loading) {
    return (
      <>
        <PageHead title="Mon profil" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement du profil…
        </div>
      </>
    );
  }

  if (error || !profile) {
    return (
      <>
        <PageHead title="Mon profil" sub={error || 'Profil introuvable.'} />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          {error || 'Aucun profil trouvé.'}
        </div>
      </>
    );
  }

  const providerProfile = profile.providerProfile;
  const providerDocs =
    remoteDocs ??
    getProviderDocuments(providerProfile);
  const docsByCategory = selectLatestDocuments(providerDocs);
  // Upload slots come from the backend document_types catalog (every
  // provider-applicable type gets its own card). When the catalog is
  // unavailable or yields nothing, fall back to the static provider list.
  const configuredSlots = providerDocumentSlotsFromTypes(docTypes);
  const slots: ProviderDocumentSlot[] =
    configuredSlots.length > 0
      ? configuredSlots
      : PROVIDER_DOCUMENT_CATEGORIES.map((code) => ({
          code,
          label: getDocumentCategoryLabel(code),
          required: isRequiredDocumentCategory(code),
        }));
  const slotByCode = new Map(slots.map((s) => [s.code, s]));
  // Configured slots plus any unexpected categories actually present in the
  // provider's documents (each keeps its own independent status).
  const displayCategories: string[] = [
    ...slots.map((s) => s.code),
    ...[...docsByCategory.keys()].filter((c) => !slotByCode.has(c)),
  ];

  return (
    <>
      <PageHead title="Mon profil professionnel" sub="Gestion de vos documents et informations" />
      
      <div className="card">
        <h3 style={{ marginBottom: 16 }}>Informations du compte</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 16 }}>
          <div><label className="text-2" style={{ fontSize: '0.8rem' }}>Société</label><div style={{ fontWeight: 600 }}>{providerProfile?.trade_name || '—'}</div></div>
          <div><label className="text-2" style={{ fontSize: '0.8rem' }}>Responsable</label><div style={{ fontWeight: 600 }}>{profile.fullName || profile.name}</div></div>
          <div><label className="text-2" style={{ fontSize: '0.8rem' }}>E-mail</label><div>{profile.email}</div></div>
          <div><label className="text-2" style={{ fontSize: '0.8rem' }}>Téléphone</label><div>{profile.phone}</div></div>
          <div><label className="text-2" style={{ fontSize: '0.8rem' }}>Opérations</label><div>{providerProfile?.operations?.join(' · ') || '—'}</div></div>
          <div><label className="text-2" style={{ fontSize: '0.8rem' }}>Services</label><div>{providerProfile?.services?.join(', ') || '—'}</div></div>
          <div><label className="text-2" style={{ fontSize: '0.8rem' }}>Zones</label><div>{providerProfile?.zones?.join(', ') || '—'}</div></div>
          <div><label className="text-2" style={{ fontSize: '0.8rem' }}>Statut compte</label>
            <div>
              <Badge tone={profile.status === 'ACTIVE' ? 'ok' : 'danger'}>
                {profile.status === 'ACTIVE' ? 'Actif' : 'Suspendu'}
              </Badge>
            </div>
          </div>
          {providerProfile?.verification_status && (
            <div><label className="text-2" style={{ fontSize: '0.8rem' }}>Statut vérification</label>
              <div>
                <Badge tone={['APPROVED', 'approved'].includes(providerProfile.verification_status) ? 'ok' : ['REJECTED', 'rejected'].includes(providerProfile.verification_status) ? 'danger' : 'warn'}>
                  {providerProfile.verification_status}
                </Badge>
              </div>
            </div>
          )}
        </div>
      </div>

      {providerProfile?.verification_status &&
        String(providerProfile.verification_status).toUpperCase() !== 'APPROVED' && (
        <div className="card notice info" style={{ marginTop: 16, padding: 16 }}>
          Votre compte est en cours de vérification. Vous pouvez dès maintenant gérer vos documents
          professionnels ci-dessous — aucun document ne sera visible par les clients tant que votre
          compte n'est pas approuvé.
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginBottom: 16 }}>Documents professionnels</h3>
        <p className="hint" style={{ marginBottom: 16 }}>
          Déposez les pièces justificatives requises pour la vérification de votre compte.
          Les documents marqués <Badge tone="danger" style={{ fontSize: 11 }}>Requis</Badge> sont obligatoires.
        </p>
        
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(320px, 100%), 1fr))', gap: 16 }}>
          {displayCategories.map((category) => {
            const doc = docsByCategory.get(category);
            const slot = slotByCode.get(category);
            const isRequired = slot?.required ?? isRequiredDocumentCategory(category);
            const label = slot?.label ?? getDocumentCategoryLabel(category);
            const status = getDocumentStatus(doc);
            const state = docStates[category] || { file: null, uploading: false, error: null };
            const canPreview = doc && isPreviewableMimeType(doc.mimeType);

            return (
              <div key={category} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 16, background: 'var(--surface)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <File size={20} style={{ color: status === 'missing' ? 'var(--danger)' : 'var(--blue)' }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <b style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</b>
                      {isRequired && <Badge tone="danger" style={{ fontSize: 11 }}>Requis</Badge>}
                      <Badge tone={STATUS_TONE[status]} style={{ fontSize: 11 }}>{DOCUMENT_STATUS_LABELS[status]}</Badge>
                    </div>
                    {doc && (
                      <div className="muted" style={{ fontSize: '0.8rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        Fichier : {doc.originalName} · {fmtSize(doc.size)} · {fmtDate(doc.createdAt || doc.uploadedAt)}
                      </div>
                    )}
                    {doc?.rejectionReason && (
                      <div className="muted" style={{ fontSize: '0.8rem', color: 'var(--danger)' }}>
                        Motif du refus : {doc.rejectionReason}
                      </div>
                    )}
                    {doc?.expiresAt && (
                      <div className="muted" style={{ fontSize: '0.8rem' }}>
                        Expire le {fmtDate(doc.expiresAt)}
                      </div>
                    )}
                    {!doc && <div className="muted" style={{ fontSize: '0.85rem' }}>Aucun fichier déposé</div>}
                  </div>
                </div>

                {state.file && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 8, background: 'var(--blue-soft)', borderRadius: 8, border: '1px solid var(--blue)' }}>
                    <File size={16} style={{ color: 'var(--blue)' }} />
                    <div style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: '0.85rem' }}>
                      {state.file.name} ({(state.file.size / 1024).toFixed(1)} Ko)
                    </div>
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => handleRemoveFile(category)}
                      disabled={state.uploading}
                      aria-label="Retirer le fichier"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                {state.error && (
                  <div className="notice warn" style={{ fontSize: '0.8rem', padding: 8 }}>
                    <AlertCircle size={14} style={{ flex: 'none', marginTop: 1 }} /> {state.error}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
                  {!state.file && !state.uploading && (
                    <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) handleFileSelect(category, file);
                        }}
                        id={`file-${category}`}
                      />
                      <button
                        type="button"
                        className="btn"
                        onClick={() => document.getElementById(`file-${category}`)?.click()}
                        disabled={state.uploading}
                      >
                        <Upload size={14} /> {getActionLabel(status)}
                      </button>
                    </label>
                  )}

                  {state.file && !state.uploading && (
                    <button
                      type="button"
                      className="btn ok"
                      onClick={() => handleUpload(category)}
                      style={{ flex: 1 }}
                      disabled={state.uploading}
                    >
                      <Upload size={14} /> Confirmer le dépôt
                    </button>
                  )}

                  {state.uploading && (
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                      <Loader2 size={16} className="spin" />
                      <span>Dépôt en cours…</span>
                    </div>
                  )}

                  {doc && canPreview && (
                    <button
                      type="button"
                      className="btn secondary sm"
                      onClick={() => handleView(doc)}
                      title="Consulter"
                    >
                      <Eye size={14} /> Voir
                    </button>
                  )}

                  {doc && (
                    <button
                      type="button"
                      className="btn secondary sm"
                      onClick={() => handleDownload(doc)}
                      title="Télécharger"
                    >
                      <Download size={14} /> Télécharger
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {providerDocs.length === 0 && (
            <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: 32, color: 'var(--muted)' }}>
              Aucun document déposé pour le moment.
            </div>
          )}
        </div>
      </div>

      {previewDoc && (
        <Modal
          title="Aperçu du document"
          onClose={() => setPreviewDoc(null)}
          maxWidth="960px"
        >
          <DocumentPreview
            key={previewDoc.id}
            doc={previewDoc}
            categoryLabel={getDocumentCategoryLabel(previewDoc.category)}
            onDownload={() => { void handleDownload(previewDoc); }}
          />
        </Modal>
      )}

      {toast.node}
    </>
  );
}