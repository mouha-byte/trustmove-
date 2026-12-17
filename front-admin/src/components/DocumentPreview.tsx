import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Download,
  ExternalLink,
  FileText,
  Loader2,
  AlertTriangle,
  RefreshCw,
  ZoomIn,
  ZoomOut,
  Maximize2,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { fmtSize, fmtDateTime } from '../lib/derive';
import type { DocumentResponse } from '../api/api.types';
import { getDocumentCategoryLabel, getDocumentStatus, getPreviewType, isPreviewableMimeType, DOCUMENT_STATUS_LABELS } from '../lib/documents';
import { fetchAuthorizedDocumentBlob } from '../lib/documentFile';
import { Badge } from './ui';

interface DocumentPreviewProps {
  /** null → missing document: details view shows the "not uploaded" state. */
  doc: DocumentResponse | null;
  categoryLabel?: string;
  providerName?: string;
  onDownload?: () => void;
  /** Extra actions rendered in the footer (e.g. admin verify buttons). */
  actions?: ReactNode;
}

const ZOOM_MIN = 50;
const ZOOM_MAX = 300;
const ZOOM_STEP = 25;
/** Below this natural pixel size an image is likely hard to read. */
const LOW_RES_THRESHOLD_PX = 800;

/** Human-readable format label: image/jpeg → JPEG, application/pdf → PDF. */
function formatLabel(mimeType: string): string {
  if (!mimeType) return '—';
  const subtype = mimeType.split('/').pop() ?? '';
  const known: Record<string, string> = {
    pdf: 'PDF',
    jpeg: 'JPEG',
    jpg: 'JPEG',
    png: 'PNG',
    gif: 'GIF',
    webp: 'WebP',
    bmp: 'BMP',
    'vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
    'vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
    'vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
    zip: 'ZIP',
    'x-zip-compressed': 'ZIP',
  };
  return known[subtype.toLowerCase()] ?? (subtype ? subtype.toUpperCase() : mimeType);
}

const STATUS_TONE: Record<string, 'ok' | 'warn' | 'danger' | 'muted'> = {
  approved: 'ok',
  pending: 'warn',
  rejected: 'danger',
  expired: 'muted',
  missing: 'danger',
};

function MetaItem({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <div className="docpv-meta-item">
      <span className="k">{label}</span>
      <span className={`v${mono ? ' mono-small' : ''}`}>{value}</span>
    </div>
  );
}

export function DocumentPreview({ doc, categoryLabel, providerName, onDownload, actions }: DocumentPreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const mimeType = doc?.mimeType ?? '';
  const previewType = getPreviewType(mimeType);
  const needsFetch = !!doc && isPreviewableMimeType(mimeType);
  const isPdf = previewType === 'pdf';
  const isImage = previewType === 'image';
  const typeLabel = categoryLabel || (doc ? getDocumentCategoryLabel(doc.category) : '');
  const isPristine = zoom === 100 && rotation === 0;
  const lowResolution =
    isImage && imgSize !== null && Math.max(imgSize.w, imgSize.h) < LOW_RES_THRESHOLD_PX;

  useEffect(() => {
    if (!doc || !needsFetch) {
      setPreviewLoading(false);
      setUrl(null);
      setPreviewError(null);
      setImgSize(null);
      return;
    }

    let mounted = true;
    let objectUrl: string | null = null;

    setPreviewLoading(true);
    setPreviewError(null);
    setUrl(null);
    setImgSize(null);
    setZoom(100);
    setRotation(0);

    (async () => {
      try {
        const { download, blob } = await fetchAuthorizedDocumentBlob(doc.id);
        let previewUrl = download.url;
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          previewUrl = objectUrl;
        }
        if (!mounted) {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          return;
        }
        setUrl(previewUrl);
      } catch (e: any) {
        if (!mounted) return;
        const status = e.statusCode;
        let msg: string;
        if (status === 401) msg = 'Session expirée. Veuillez vous reconnecter.';
        else if (status === 403) msg = 'Accès non autorisé à ce document.';
        else if (status === 404) msg = 'Fichier introuvable ou lien expiré.';
        else if (status === 410) msg = 'Lien de téléchargement expiré. Réessayez.';
        else msg = e.message || 'Impossible de charger le document.';
        setPreviewError(msg);
      } finally {
        if (mounted) setPreviewLoading(false);
      }
    })();

    return () => {
      mounted = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [doc?.id, needsFetch, retryNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleOpenInNewTab = () => {
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleRetry = () => {
    setRetryNonce((n) => n + 1);
  };

  const handleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else {
        void el.requestFullscreen?.();
      }
    } catch {
      /* fullscreen not supported */
    }
  };

  const zoomBy = (delta: number) => {
    setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z + delta)));
  };

  const rotateBy = (delta: number) => {
    setRotation((r) => (r + delta + 360) % 360);
  };

  const resetView = () => {
    setZoom(100);
    setRotation(0);
  };

  const docStatus = getDocumentStatus(doc);
  const transform = `rotate(${rotation}deg)`;
  const viewerActive = !!doc && needsFetch && !previewLoading && !previewError && !!url;

  // Keyboard shortcuts while the preview is usable: +/= zoom in, - zoom out,
  // 0 reset. Ignored when typing in a field; Escape is handled by Modal.
  useEffect(() => {
    if (!viewerActive || !isImage) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(ZOOM_STEP); }
      else if (e.key === '-') { e.preventDefault(); zoomBy(-ZOOM_STEP); }
      else if (e.key === '0') { e.preventDefault(); resetView(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="document-preview docpv">
      {/* --- En-tête : fichier + statut (type de document dans le titre du modal) --- */}
      <div className="docpv-head">
        <FileText size={20} className="docpv-icon" aria-hidden="true" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="docpv-name" title={typeLabel || doc?.originalName}>
            {typeLabel || 'Document'}
          </div>
          {doc && (
            <div className="docpv-sub" title={doc.originalName}>
              {doc.originalName} · {fmtSize(doc.size)} · {formatLabel(doc.mimeType)}
            </div>
          )}
        </div>
        {doc && <Badge tone={STATUS_TONE[docStatus] ?? 'muted'}>{DOCUMENT_STATUS_LABELS[docStatus]}</Badge>}
      </div>

      {/* --- Corps : aperçu (principal) + panneau d'infos (latéral) --- */}
      <div className="docpv-body">
        <div className="docpv-main">
          {!doc ? (
            <div className="notice warn" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
              <AlertTriangle size={28} style={{ color: 'var(--warn)' }} />
              <div style={{ fontWeight: 600 }}>Aucun document téléversé.</div>
              <div className="muted" style={{ fontSize: '0.85rem' }}>
                Ce document n'a pas encore été déposé par le transitaire.
              </div>
            </div>
          ) : !needsFetch ? (
            <div className="notice info" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
              <AlertTriangle size={32} style={{ color: 'var(--blue)' }} />
              <div style={{ fontWeight: 600 }}>Aperçu non disponible</div>
              <div className="muted">
                Le format {formatLabel(doc.mimeType)} ne peut pas être affiché directement.
              </div>
              {onDownload && (
                <button className="btn" onClick={onDownload}>
                  <Download size={14} /> Télécharger le fichier
                </button>
              )}
            </div>
          ) : previewLoading ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', justifyContent: 'center' }}>
              <Loader2 size={28} className="spin" />
              <div style={{ color: 'var(--text-2)' }}>Chargement du document…</div>
            </div>
          ) : previewError || !url ? (
            <div className="notice warn" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
              <AlertTriangle size={28} style={{ color: 'var(--warn)' }} />
              <div>{previewError || 'Impossible d\'afficher le document.'}</div>
              <button className="btn secondary sm" onClick={handleRetry}>
                Réessayer
              </button>
            </div>
          ) : (
            <>
              {/* Toolbar : zoom / rotation / plein écran / actualiser */}
              <div className="docpv-toolbar">
                <div className="muted" style={{ fontSize: '0.8rem' }}>
                  {isImage ? `Zoom ${zoom} %` : 'Document PDF'}
                </div>
                <div className="docpv-tools">
                  {isImage && (
                    <>
                      <button
                        className="btn secondary sm"
                        onClick={() => zoomBy(-ZOOM_STEP)}
                        disabled={zoom <= ZOOM_MIN}
                        aria-label="Zoom arrière"
                        title="Zoom arrière"
                      >
                        <ZoomOut size={14} />
                      </button>
                      <button
                        className="btn secondary sm"
                        onClick={() => zoomBy(ZOOM_STEP)}
                        disabled={zoom >= ZOOM_MAX}
                        aria-label="Zoom avant"
                        title="Zoom avant"
                      >
                        <ZoomIn size={14} />
                      </button>
                    </>
                  )}
                  {isImage && (
                    <>
                      <button
                        className="btn secondary sm"
                        onClick={() => rotateBy(-90)}
                        aria-label="Pivoter à gauche"
                        title="Pivoter à gauche"
                      >
                        <RotateCcw size={14} />
                      </button>
                      <button
                        className="btn secondary sm"
                        onClick={() => rotateBy(90)}
                        aria-label="Pivoter à droite"
                        title="Pivoter à droite"
                      >
                        <RotateCw size={14} />
                      </button>
                    </>
                  )}
                  <button
                    className="btn secondary sm"
                    onClick={resetView}
                    disabled={isPristine}
                    aria-label="Réinitialiser l'aperçu"
                    title="Réinitialiser zoom et rotation"
                  >
                    Réinitialiser
                  </button>
                  <button
                    className="btn secondary sm"
                    onClick={handleFullscreen}
                    aria-label="Plein écran"
                    title="Plein écran"
                  >
                    <Maximize2 size={14} />
                  </button>
                  <button
                    className="btn secondary sm"
                    onClick={handleRetry}
                    aria-label="Actualiser l'aperçu"
                    title="Actualiser l'aperçu"
                  >
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>

              <div
                ref={stageRef}
                className={`docpv-stage${isPdf ? ' pdf' : ''}`}
              >
                {isPdf ? (
                  <div style={{ transform, transformOrigin: 'top center', width: '100%', height: '100%' }}>
                    <iframe
                      src={url}
                      title={`Aperçu PDF - ${doc.originalName}`}
                      style={{
                        width: '100%',
                        height: '100%',
                        minHeight: '100%',
                        border: 'none',
                        background: 'var(--surface)',
                      }}
                    />
                  </div>
                ) : (
                  <img
                    src={url}
                    alt={doc.originalName}
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth && img.naturalHeight) {
                        setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
                      }
                    }}
                    style={
                      zoom <= 100
                        ? {
                            display: 'block',
                            maxWidth: '100%',
                            maxHeight: '100%',
                            minHeight: 200,
                            objectFit: 'contain',
                            transform,
                            transformOrigin: 'top center',
                          }
                        : {
                            display: 'block',
                            width: `${zoom}%`,
                            maxWidth: 'none',
                            height: 'auto',
                            transform,
                            transformOrigin: 'top center',
                          }
                    }
                    onError={() => {
                      setPreviewError('Impossible de charger l\'image.');
                      setUrl(null);
                    }}
                  />
                )}
              </div>

              {lowResolution && (
                <div className="notice warn" style={{ fontSize: '0.8rem', alignItems: 'center' }}>
                  <AlertTriangle size={14} style={{ flex: 'none', marginTop: 1 }} />
                  <span>
                    Qualité potentiellement insuffisante ({imgSize?.w}×{imgSize?.h} px) —
                    vérifiez le document en plein écran ou demandez une version plus lisible.
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* --- Panneau latéral : métadonnées + détails techniques --- */}
        {doc && (
          <aside className="docpv-side">
            <div className="docpv-meta">
              <MetaItem label="Type de document" value={typeLabel || '—'} />
              <MetaItem label="Transitaire" value={providerName || '—'} />
              <MetaItem label="Format" value={formatLabel(doc.mimeType)} />
              <MetaItem label="Taille" value={fmtSize(doc.size)} />
              {imgSize && <MetaItem label="Résolution" value={`${imgSize.w} × ${imgSize.h} px`} />}
              <MetaItem label="Téléversé le" value={doc.createdAt ? fmtDateTime(doc.createdAt) : null} />
              {doc.expiresAt && <MetaItem label="Expire le" value={fmtDateTime(doc.expiresAt)} />}
              {doc.rejectionReason && <MetaItem label="Motif de refus" value={doc.rejectionReason} />}
            </div>
            <details className="docpv-details">
              <summary>Détails techniques</summary>
              <div className="docpv-meta" style={{ marginTop: 6 }}>
                <MetaItem label="ID document" value={doc.id} mono />
                <MetaItem label="Nom du fichier" value={doc.originalName} mono />
                <MetaItem label="Type MIME" value={doc.mimeType} mono />
                {doc.updatedAt && <MetaItem label="Dernière mise à jour" value={fmtDateTime(doc.updatedAt)} />}
              </div>
            </details>
          </aside>
        )}
      </div>

      {/* --- Pied : actions de consultation à gauche, validation à droite --- */}
      {doc && (
        <div className="docpv-actions">
          {onDownload && (
            <button className="btn secondary sm" onClick={onDownload}>
              <Download size={14} /> Télécharger
            </button>
          )}
          {url && (
            <button className="btn secondary sm" onClick={handleOpenInNewTab}>
              <ExternalLink size={14} /> Nouvel onglet
            </button>
          )}
          <span className="spacer" />
          {actions}
        </div>
      )}
    </div>
  );
}
