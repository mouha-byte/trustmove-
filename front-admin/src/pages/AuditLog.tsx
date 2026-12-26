import { useEffect, useState } from 'react';
import { Empty, PageHead } from '../components/ui';
import { fmtDateTime } from '../lib/derive';
import { adminService, type AuditLogPage } from '../services/admin.service';

const ACTIONS: Record<string, string> = {
  LOGIN_SUCCESS: 'Connexion',
  LOGIN_FAILED: 'Connexion refusée',
  LOGIN_BLOCKED_EMAIL_NOT_VERIFIED: 'Connexion bloquée : e-mail non vérifié',
  LOGOUT: 'Déconnexion',
  TOKEN_REFRESHED: 'Session prolongée',
  CREATE_CLIENT_ACCOUNT: 'Compte client créé',
  CREATE_PROVIDER_ACCOUNT: 'Compte transitaire créé',
  PROFILE_UPDATED: 'Profil modifié',
  ACCOUNT_DELETED: 'Compte supprimé',
  ACCOUNT_DELETION_CONFIRMED: 'Suppression de compte confirmée',
  PROVIDER_VERIFICATION_APPROVED: 'Transitaire approuvé',
  PROVIDER_VERIFICATION_REJECTED: 'Transitaire refusé',
  PROVIDER_VERIFICATION_PENDING: 'Transitaire remis en attente',
  DOCUMENT_DOWNLOAD: 'Document téléchargé',
  DOCUMENT_VERIFIED_APPROVED: 'Document approuvé',
  DOCUMENT_VERIFIED_REJECTED: 'Document refusé',
  TRANSIT_CREATED: 'Demande créée',
  OFFER_ACCEPTED: 'Offre acceptée',
};

export default function AuditLog() {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<AuditLogPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    adminService
      .auditLogs(page)
      .then((r) => { if (mounted) { setResult(r); setError(null); } })
      .catch((e: any) => { if (mounted) setError(e.message || 'Impossible de charger le journal.'); });
    return () => { mounted = false; };
  }, [page]);

  return (
    <>
      <PageHead title="Journal d’audit" sub={result ? `${result.count} actions enregistrées` : 'Actions enregistrées par le serveur'} />
      {error && <div className="card notice warn" style={{ padding: 24 }}>{error}</div>}
      {!error && !result && <div className="card" style={{ textAlign: 'center', padding: 40 }}>Chargement du journal…</div>}
      {!error && result && (
        <div className="card">
          {result.data.length === 0 ? (
            <Empty text="Aucune action enregistrée." />
          ) : (
            <div className="table-wrap" style={{ border: 0 }}>
              <table>
                <thead>
                  <tr><th>Date</th><th>Action</th><th>Utilisateur</th><th>Rôle</th></tr>
                </thead>
                <tbody>
                  {result.data.map((l) => (
                    <tr key={l.id}>
                      <td>{fmtDateTime(l.created_at)}</td>
                      <td>{ACTIONS[l.action] ?? l.action}</td>
                      <td>{l.user_name || l.user_email || '—'}{l.user_name && l.user_email ? <div className="muted">{l.user_email}</div> : null}</td>
                      <td>{l.user_role || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="actions" style={{ alignItems: 'center' }}>
            <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Précédent</button>
            <span className="muted">Page {result.page} sur {Math.max(1, result.totalPages)}</span>
            <button className="btn ghost sm" disabled={page >= result.totalPages} onClick={() => setPage(page + 1)}>Suivant</button>
          </div>
        </div>
      )}
    </>
  );
}
