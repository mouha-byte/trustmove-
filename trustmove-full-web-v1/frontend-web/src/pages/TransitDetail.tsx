import { useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download, Eye, FileText, Loader2 } from 'lucide-react';
import {
  Badge,
  KV,
  Modal,
  PageHead,
  useToast,
} from '../components/ui';
import { useStore } from '../store/store';
import { fmtDate, fmtDateTime, fmtMoney, fmtSize } from '../lib/derive';
import {
  completedStageCount,
  dossierStatusLabel,
  dossierStatusTone,
  executionStageStatusLabel,
  executionStageStatusTone,
  executionStageTitle,
  normalizeTransitOffer,
  offerStatusLabel,
  offerStatusTone,
  paymentStatusLabel,
  requestStatusLabel,
  requestTypeLabel,
  sortedExecutionStages,
  stageOutcomeLabel,
  stageSequence,
} from '../lib/execution';
import { transitService } from '../services/transit.service';
import { offerService } from '../services/offer.service';
import { DocumentPreview } from '../components/DocumentPreview';
import {
  getDocumentCategoryLabel,
  normalizeDocumentResponse,
} from '../lib/documents';
import type {
  DocumentResponse,
  EligibleProvider,
  Transit,
  TransitOffer,
} from '../api/api.types';
import { fetchAuthorizedDocumentBlob, triggerBlobDownload, triggerUrlDownload } from '../lib/documentFile';

export function TransitDetail() {
  const { hasRole } = useStore();
  const isSuperAdmin = hasRole('SUPER_ADMIN');
  const isOps = hasRole('RESPONSABLE_OPERATIONS');
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [t, setT] = useState<Transit | null>(null);
  const [eligibleProviders, setEligibleProviders] = useState<EligibleProvider[]>([]);
  const [offers, setOffers] = useState<TransitOffer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DocumentResponse | null>(null);
  const [docBusy, setDocBusy] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        if (!id) throw new Error('ID manquant');
        const [transit, providers, allOffers] = await Promise.all([
          transitService.byId(id),
          transitService
            .eligibleProviders(id)
            .then((p) => p as EligibleProvider[])
            .catch(() => [] as EligibleProvider[]),
          // GET /offers has no requestId filter — admins receive the full
          // operational list, so we filter client-side by request_id.
          offerService
            .list(1, 500)
            .then((rows) =>
              (rows as unknown[])
                .map(normalizeTransitOffer)
                .filter((o): o is TransitOffer => o !== null && o.request_id === id),
            )
            .catch(() => [] as TransitOffer[]),
        ]);
        if (!mounted) return;
        setT(transit);
        setEligibleProviders(providers);
        setOffers(allOffers);
      } catch (e: any) {
        if (!mounted) return;
        const statusCode = e.statusCode;
        if (statusCode === 403) {
          setError('Accès refusé : vous n\'avez pas la permission de voir ce transit.');
        } else if (statusCode === 401) {
          setError('Session expirée. Veuillez vous reconnecter.');
        } else if (statusCode === 404) {
          setError('Transit introuvable.');
        } else if (statusCode === 500) {
          setError('Erreur serveur. Veuillez réessayer plus tard.');
        } else {
          setError(e.message || 'Impossible de charger le transit.');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    return () => { mounted = false; };
  }, [id]);

  if (loading) {
    return (
      <>
        <PageHead title="Transit" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement du transit…
        </div>
      </>
    );
  }

  if (error || !t) {
    return (
      <>
        <Link to="/transits" className="row" style={{ marginBottom: 12 }}>
          <ArrowLeft size={16} /> Retour aux transits
        </Link>
        <PageHead title="Transit" sub={error || 'Transit introuvable.'} />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          {error || 'Aucun transit trouvé.'}
        </div>
      </>
    );
  }

  const stepLabel = (s: string | null) => {
    if (!s) return '—';
    const labels: Record<string, string> = {
      CREATED: 'Créé',
      DOCUMENTS_SUBMITTED: 'Documents soumis',
      DOCUMENTS_VERIFIED: 'Documents vérifiés',
      VISIT_SCHEDULED: 'Visite programmée',
      VISIT_COMPLETED: 'Visite terminée',
      ADMISSIBLE_CONFORME: 'Admis conforme',
      DUTIES_CALCULATED: 'Droits et taxes calculés',
      PAYMENT_PENDING: 'Paiement en attente',
      PAYMENT_COMPLETED: 'Paiement terminé',
      RELEASED: 'Dédouané',
      CLOSED: 'Clôturé',
    };
    return labels[s] ?? s;
  };

  // Documents attached to THIS transit only — GET /transits/:id returns the
  // request_documents rows for this request_id; nothing global is queried.
  const canViewTransitDocuments = isSuperAdmin || isOps;
  const transitDocs: DocumentResponse[] = (Array.isArray(t.documents) ? t.documents : [])
    .map((d: unknown) =>
      normalizeDocumentResponse(
        d && typeof d === 'object'
          ? { ...(d as Record<string, unknown>), category: (d as any).category ?? (d as any).description }
          : d,
      ),
    )
    .filter((d): d is DocumentResponse => d !== null)
    .filter((d, i, arr) => arr.findIndex((x) => x.id === d.id) === i);

  const docTitle = (d: DocumentResponse) =>
    d.category ? getDocumentCategoryLabel(d.category) : d.originalName;

  const handleDocDownload = async (doc: DocumentResponse) => {
    if (docBusy) return;
    setDocBusy(doc.id);
    setDocError(null);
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
      const status = e.statusCode;
      const msg =
        status === 401 ? 'Session expirée. Veuillez vous reconnecter.'
        : status === 403 ? 'Accès non autorisé.'
        : status === 404 ? 'Fichier introuvable.'
        : status === 410 ? 'Lien expiré. Réessayez.'
        : e.message || 'Échec du téléchargement.';
      setDocError(msg);
      toast.show(msg, true);
    } finally {
      setDocBusy(null);
    }
  };

  return (
    <>
      <Link to="/transits" className="row" style={{ marginBottom: 12 }}>
        <ArrowLeft size={16} /> Retour aux transits
      </Link>
      <PageHead
        title={t.reference_number ?? t.ref ?? 'Transit'}
        sub={`Créé le ${fmtDate(t.created_at)} · Statut : ${requestStatusLabel(t.status)}`}
      />

      <div className="notice info" style={{ marginBottom: 16 }}>
        <span>
          {isSuperAdmin ? 'Accès SUPER_ADMIN' : isOps ? 'Accès opérations' : 'Accès limité'}
        </span>
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>Transit</h3>
          <KV k="Référence">{t.reference_number ?? t.ref ?? '—'}</KV>
          <KV k="Type">{requestTypeLabel(t.request_type)}</KV>
          <KV k="Statut">{requestStatusLabel(t.status)}</KV>
          <KV k="Étape de workflow">{stepLabel(t.step)}</KV>
          <KV k="Marchandise">{t.goods_description ?? '—'}</KV>
          <KV k="Catégorie">{t.goods_category ?? '—'}</KV>
          <KV k="Quantité">{t.goods_quantity ?? '—'} {t.goods_unit ?? ''}</KV>
          <KV k="Valeur commerciale">{fmtMoney(t.commercial_value ?? 0)} {t.currency ?? 'TND'}</KV>
          <KV k="Facture">{t.invoice_number ?? '—'}</KV>
          <KV k="Origine">{t.origin_address ?? '—'}</KV>
          <KV k="Destination">{t.destination_address ?? '—'}</KV>
          <KV k="Port/Aéroport">{t.metadata ? String((t.metadata as any)?.portAirport ?? '—') : '—'}</KV>
          <KV k="Créé le">{fmtDateTime(t.created_at)}</KV>
          <KV k="Mis à jour le">{fmtDateTime(t.updated_at)}</KV>
        </div>

        <div className="card">
          <h3>Paiement</h3>
          {t.payment ? (
            <>
              <KV k="Statut">{paymentStatusLabel(t.payment.status)}</KV>
              <KV k="Référence">{t.payment.reference ?? '—'}</KV>
              <KV k="Montant">{fmtMoney(t.payment.amount ?? 0)} {t.payment.currency ?? 'TND'}</KV>
            </>
          ) : (
            <p className="muted">Aucun paiement enregistré.</p>
          )}
        </div>
      </div>

      <DossierSection transit={t} offers={offers} />

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Offres ({offers.length})</h3>
        {offers.length === 0 ? (
          <p className="muted">Aucune offre pour ce transit.</p>
        ) : (
          <div className="table-wrap" style={{ border: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>Prestataire</th>
                  <th>Montant</th>
                  <th>Statut</th>
                  <th>Soumise le</th>
                </tr>
              </thead>
              <tbody>
                {offers.map((o) => (
                  <tr key={o.id}>
                    <td>
                      {o.providerName ?? '—'}
                      {o.id === (t.selected_offer_id ?? t.selectedOfferId) && (
                        <Badge tone="ok" style={{ marginLeft: 8 }}>Sélectionnée</Badge>
                      )}
                    </td>
                    <td className="mono">{fmtMoney(o.total_price ?? o.totalPrice ?? 0)} {o.currency ?? 'TND'}</td>
                    <td>
                      <Badge tone={offerStatusTone(o.status)}>{offerStatusLabel(o.status)}</Badge>
                    </td>
                    <td>{fmtDateTime(o.submitted_at ?? o.submittedAt ?? o.created_at ?? o.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Prestataires éligibles ({eligibleProviders.length})</h3>
        {eligibleProviders.length === 0 ? (
          <p className="muted">Aucun prestataire éligible pour ce transit.</p>
        ) : (
          <div className="table-wrap" style={{ border: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>E-mail</th>
                  <th>Société</th>
                  <th>Vérification</th>
                  <th>Zones</th>
                </tr>
              </thead>
              <tbody>
                {eligibleProviders.map((p) => (
                  <tr key={p.id}>
                    <td>{p.firstName ?? ''} {p.lastName ?? ''}</td>
                    <td>{p.email ?? '—'}</td>
                    <td>{p.businessName ?? '—'}</td>
                    <td>{p.verificationStatus ?? '—'}</td>
                    <td>{(p.zones ?? []).join(', ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {canViewTransitDocuments && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3>Documents du transit ({transitDocs.length})</h3>
          {transitDocs.length === 0 ? (
            <p className="muted">Aucun document joint à ce transit.</p>
          ) : (
            <div className="stack">
              {transitDocs.map((doc) => {
                const title = docTitle(doc);
                const busy = docBusy === doc.id;
                return (
                  <div
                    className="docitem clickable"
                    key={doc.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setPreviewDoc(doc)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPreviewDoc(doc);
                      }
                    }}
                  >
                    <div className="docitem-head">
                      <div className="docitem-name">{title}</div>
                    </div>
                    <div className="docitem-file">
                      <FileText size={18} />
                      <span className="docitem-filename">{doc.originalName}</span>
                    </div>
                    <div className="docitem-meta">
                      {fmtSize(doc.size)} · {doc.mimeType} · {fmtDate(doc.createdAt || doc.uploadedAt)}
                    </div>
                    <div className="docitem-actions">
                      {busy ? (
                        <Loader2 size={16} className="spin" />
                      ) : (
                        <>
                          <button
                            className="btn secondary sm"
                            onClick={(e) => { e.stopPropagation(); setPreviewDoc(doc); }}
                            aria-label={`Aperçu de ${title}`}
                            title="Aperçu"
                          >
                            <Eye size={14} /> Aperçu
                          </button>
                          <button
                            className="btn secondary sm"
                            onClick={(e) => { e.stopPropagation(); void handleDocDownload(doc); }}
                            aria-label={`Télécharger ${title}`}
                            title="Télécharger"
                          >
                            <Download size={14} /> Télécharger
                          </button>
                        </>
                      )}
                    </div>
                    {docError && <div className="notice warn" style={{ fontSize: '0.85rem' }}>{docError}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {previewDoc && (
        <Modal title="Aperçu du document" onClose={() => setPreviewDoc(null)} maxWidth="960px">
          <DocumentPreview
            doc={previewDoc}
            categoryLabel={docTitle(previewDoc)}
            providerName={t.client?.name ?? undefined}
            onDownload={() => void handleDocDownload(previewDoc)}
          />
        </Modal>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Contact client</h3>
        {t.client ? (
          <>
            <KV k="Nom">{t.client.name ?? '—'}</KV>
            <KV k="Téléphone">{t.client.phone ?? '—'}</KV>
            <KV k="E-mail">{t.client.email ?? '—'}</KV>
          </>
        ) : (
          <p className="muted">Contact client non accessible.</p>
        )}
      </div>

      {toast.node}
    </>
  );
}

/**
 * Execution dossier: selected offer summary + ordered workflow stages.
 * All labels come from backend-resolved business data (provider name,
 * template titles, statuses) — internal UUIDs are never rendered.
 */
function DossierSection({ transit, offers }: { transit: Transit; offers: TransitOffer[] }) {
  const dossier = transit.dossier;
  if (!dossier) {
    return (
      <div className="card" style={{ marginTop: 16 }}>
        <h3>Dossier d'exécution</h3>
        <p className="muted">Aucun dossier d'exécution pour ce transit.</p>
      </div>
    );
  }

  const stages = sortedExecutionStages(dossier.stages);
  const done = completedStageCount(stages);
  const selectedOfferId = dossier.selected_offer_id ?? transit.selected_offer_id ?? transit.selectedOfferId;
  const selected =
    transit.selectedOffer ??
    offers.find((o) => o.id === selectedOfferId) ??
    null;
  const providerName = selected?.providerName ?? dossier.providerName ?? null;

  return (
    <>
      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <div className="card">
          <h3>Offre sélectionnée</h3>
          {selected || providerName ? (
            <>
              <KV k="Transporteur">{providerName ?? '—'}</KV>
              <KV k="Montant">
                {selected?.total_price != null || selected?.totalPrice != null
                  ? `${fmtMoney(selected.total_price ?? selected.totalPrice)} ${selected.currency ?? 'TND'}`
                  : '—'}
              </KV>
              <KV k="Statut">
                <Badge tone={offerStatusTone(selected?.status)}>{offerStatusLabel(selected?.status)}</Badge>
              </KV>
              {selected?.service_duration_days != null && (
                <KV k="Délai annoncé">{selected.service_duration_days} jour{selected.service_duration_days > 1 ? 's' : ''}</KV>
              )}
              <KV k="Soumise le">{fmtDateTime(selected?.submitted_at ?? selected?.submittedAt ?? selected?.created_at)}</KV>
              <KV k="Sélectionnée le">{fmtDateTime(selected?.selected_at)}</KV>
            </>
          ) : (
            <p className="muted">
              {selectedOfferId
                ? 'Offre sélectionnée — détails en cours de chargement ou indisponibles.'
                : 'Aucune offre n\'a encore été sélectionnée pour ce dossier.'}
            </p>
          )}
        </div>

        <div className="card">
          <h3>Dossier d'exécution</h3>
          <KV k="Référence">{dossier.reference_number ?? '—'}</KV>
          <KV k="Type">{requestTypeLabel(dossier.execution_type)}</KV>
          <KV k="Statut">
            <Badge tone={dossierStatusTone(dossier.status)}>{dossierStatusLabel(dossier.status)}</Badge>
          </KV>
          <KV k="Avancement">{done}/{stages.length} étapes terminées</KV>
          <KV k="Démarré le">{fmtDateTime(dossier.started_at)}</KV>
          <KV k="Clôturé le">{fmtDateTime(dossier.completed_at)}</KV>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Étapes de l'exécution ({stages.length})</h3>
        {stages.length === 0 ? (
          <p className="muted">Aucune étape définie pour ce dossier.</p>
        ) : (
          <div className="stack">
            {stages.map((s) => {
              const seq = stageSequence(s);
              const outcome = stageOutcomeLabel(s.outcome);
              return (
                <div
                  key={s.id}
                  className="row between"
                  style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <strong>
                        {seq > 0 ? `${String(seq).padStart(2, '0')} — ` : ''}
                        {executionStageTitle(s)}
                      </strong>
                      {s.isPaymentStage && <Badge tone="blue">Paiement</Badge>}
                    </div>
                    <div className="muted" style={{ fontSize: '0.85rem', marginTop: 2 }}>
                      {s.status === 'completed' && s.completed_at
                        ? `Terminée le ${fmtDateTime(s.completed_at)}`
                        : s.status === 'in_progress' && s.started_at
                          ? `Démarrée le ${fmtDateTime(s.started_at)}`
                          : 'En attente'}
                      {outcome ? ` · Résultat : ${outcome}` : ''}
                      {s.exception_description ? ` · ${s.exception_description}` : ''}
                    </div>
                  </div>
                  <Badge tone={executionStageStatusTone(s.status)}>
                    {executionStageStatusLabel(s.status)}
                  </Badge>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
