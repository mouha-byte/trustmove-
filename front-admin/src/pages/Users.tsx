import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/store';
import {
  Badge,
  DecisionModal,
  Empty,
  KV,
  Modal,
  PageHead,
  SearchBox,
  Tabs,
  VerifBadge,
  useToast,
} from '../components/ui';
import { fmtDate } from '../lib/derive';
import { userService } from '../services/user.service';
import { adminService } from '../services/admin.service';

export default function Users() {
  const { hasRole } = useStore();
  const isSuperAdmin = hasRole('SUPER_ADMIN');
  const canManageProviders = hasRole('SUPER_ADMIN') || hasRole('RESPONSABLE_OPERATIONS');
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [role, setRole] = useState<'all' | 'CLIENT' | 'TRANSITAIRE' | 'SUPER_ADMIN' | 'RESPONSABLE_OPERATIONS'>('all');
  const [sel, setSel] = useState<any | null>(null);
  const [modal, setModal] = useState<null | 'suspend' | 'verify' | 'password'>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      try {
        const data = await userService.list();
        if (mounted) setUsers(data);
      } catch (e: any) {
        if (mounted) setError(e.message || 'Impossible de charger les utilisateurs.');
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    return () => { mounted = false; };
  }, []);

  const list = users.filter(
    (u) =>
      (role === 'all' || u.role === role) &&
      `${u.fullName || u.name} ${u.email} ${u.phone} ${u.providerProfile?.trade_name || ''}`.toLowerCase().includes(q.toLowerCase()),
  );
  const current = sel ? users.find((u) => u.id === sel.id) ?? null : null;

  const PERMS: Record<string, string[]> = {
    CLIENT: [
      'Créer et suivre ses demandes',
      'Comparer et choisir une offre (24 h)',
      'Payer les redevances TrustMove en ligne',
      'Consulter les étapes et remarques du dossier',
    ],
    TRANSITAIRE: [
      'Recevoir les demandes de ses zones (compte approuvé)',
      'Envoyer des offres (validité 24 h fixée par le système)',
      'Mettre à jour les étapes du dossier',
      'Ne peut pas confirmer l\'étape 7 (réservé à l\'admin)',
    ],
    SUPER_ADMIN: [
      'Administration complète de la plateforme',
      'Gestion des utilisateurs et des rôles',
      'Réglages globaux',
    ],
    RESPONSABLE_OPERATIONS: [
      'Vérification et approbation des professionnels',
      'Suivi opérationnel des demandes et offres',
      'Surveillance des dossiers d\'exécution',
    ],
  };

  if (loading) {
    return (
      <>
        <PageHead title="Utilisateurs" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement des utilisateurs…
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHead title="Utilisateurs" sub="Recherche, données du compte, rôle et statut" />
        <div className="card notice warn" style={{ padding: 24 }}>{error}</div>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="Utilisateurs"
        sub="Recherche, données du compte, rôle et statut"
        right={<SearchBox value={q} onChange={setQ} placeholder="Nom, e-mail, téléphone, société…" />}
      />
      <Tabs
        value={role}
        onChange={setRole}
        items={[
          { id: 'all', label: 'Tous', count: users.length },
          { id: 'CLIENT', label: 'Clients', count: users.filter((u) => u.role === 'CLIENT').length },
          { id: 'TRANSITAIRE', label: 'Transitaires', count: users.filter((u) => u.role === 'TRANSITAIRE').length },
          { id: 'SUPER_ADMIN', label: 'Super Admin', count: users.filter((u) => u.role === 'SUPER_ADMIN').length },
          { id: 'RESPONSABLE_OPERATIONS', label: 'Resp. Opérations', count: users.filter((u) => u.role === 'RESPONSABLE_OPERATIONS').length },
        ]}
      />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nom</th>
              <th>Rôle</th>
              <th>Téléphone</th>
              <th>E-mail</th>
              <th>Inscrit le</th>
              <th>Compte</th>
              <th>Vérification</th>
            </tr>
          </thead>
          <tbody>
            {list.map((u) => (
              <tr
                key={u.id}
                className="click"
                tabIndex={0}
                onClick={() => setSel(u)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSel(u);
                  }
                }}
              >
                <td>
                  <b>{u.fullName || u.name}</b>
                  {u.providerProfile && <div className="muted">{u.providerProfile.trade_name}</div>}
                </td>
                <td>{u.role === 'CLIENT' ? 'Client' : u.role === 'SUPER_ADMIN' ? 'Super Admin' : u.role === 'RESPONSABLE_OPERATIONS' ? 'Resp. Opérations' : 'Transitaire'}</td>
                <td className="mono">{u.phone}</td>
                <td>{u.email}</td>
                <td>{fmtDate(u.created_at || u.createdAt)}</td>
                <td>
                  <Badge tone={u.status === 'ACTIVE' ? 'ok' : 'danger'}>
                    {u.status === 'ACTIVE' ? 'Actif' : u.status === 'SUSPENDED' ? 'Suspendu' : 'Désactivé'}
                  </Badge>
                </td>
                <td>
                  {u.providerProfile ? (
                    <VerifBadge v={(u.providerProfile.verification_status ?? 'pending') as any} />
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <Empty text="Aucun utilisateur trouvé." />}
      </div>

      {current && (
        <Modal title={current.fullName || current.name} onClose={() => setSel(null)}>
          <KV k="Rôle">{current.role === 'CLIENT' ? 'Client' : current.role === 'SUPER_ADMIN' ? 'Super Administrateur' : current.role === 'RESPONSABLE_OPERATIONS' ? 'Responsable Opérations' : 'Transitaire (agent en douane)'}</KV>
          <KV k="Téléphone">{current.phone}</KV>
          <KV k="E-mail">{current.email}</KV>
          <KV k="Inscrit le">{fmtDate(current.created_at || current.createdAt)}</KV>
          <KV k="Compte">
            <Badge tone={current.status === 'ACTIVE' ? 'ok' : 'danger'}>
              {current.status === 'ACTIVE' ? 'Actif' : current.status === 'SUSPENDED' ? 'Suspendu' : 'Désactivé'}
            </Badge>
          </KV>
          {current.providerProfile?.verification_reason && (
            <KV k="Motif">{current.providerProfile.verification_reason}</KV>
          )}
          {current.providerProfile && (
            <KV k="Vérification">
              <VerifBadge v={(current.providerProfile.verification_status ?? 'pending') as any} />
            </KV>
          )}
          <h3 style={{ marginTop: 14 }}>Rôle et permissions</h3>
          <ul className="text-2" style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
            {(PERMS[current.role] || []).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <div className="actions">
            {current.providerProfile && canManageProviders && (
              <Link className="btn secondary" to={`/transitaires/${current.id}`}>
                Dossier de vérification
              </Link>
            )}
            {isSuperAdmin && current.status === 'ACTIVE' ? (
              <button className="btn danger" onClick={() => setModal('suspend')}>
                Suspendre le compte
              </button>
            ) : isSuperAdmin ? (
              <button className="btn ok" onClick={() => setModal('suspend')}>
                Réactiver le compte
              </button>
            ) : (
              <button className="btn ok" disabled>Réservé au Super Admin</button>
            )}
            {isSuperAdmin && current.role !== 'SUPER_ADMIN' && (
              <>
                <button
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    userService
                      .unlock(current.id)
                      .then(() => toast.show('Compte déverrouillé.'))
                      .catch((e: any) => toast.show(e.message || 'Échec du déverrouillage.', true))
                      .finally(() => setBusy(false));
                  }}
                >
                  Déverrouiller
                </button>
                <button className="btn secondary" onClick={() => setModal('password')}>
                  Changer le mot de passe
                </button>
              </>
            )}
          </div>
          {modal === 'password' && (
            <PasswordModal
              name={current.email}
              onClose={() => setModal(null)}
              onSave={(password) =>
                userService
                  .setPassword(current.id, password)
                  .then(() => {
                    toast.show('Mot de passe changé.');
                    setModal(null);
                  })
                  .catch((e: any) => toast.show(e.message || 'Échec du changement de mot de passe.', true))
              }
            />
          )}
          {modal === 'suspend' && (
            <DecisionModal
              title={current.status === 'ACTIVE' ? 'Suspendre ce compte' : 'Réactiver ce compte'}
              description={current.status === 'ACTIVE'
                ? 'Une suspension doit être justifiée. Le motif est enregistré avec la date et votre nom.'
                : 'La réactivation rendra le compte à nouveau actif.'}
              confirmLabel={current.status === 'ACTIVE' ? 'Suspendre' : 'Réactiver'}
              reasonRequired={current.status === 'ACTIVE'}
              danger={current.status === 'ACTIVE'}
              onClose={() => setModal(null)}
              onConfirm={(_reason) => {
                try {
                  const newStatus = current.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
                  userService
                    .updateStatus(current.id, newStatus as 'PENDING' | 'APPROVED' | 'SUSPENDED')
                    .then(() => {
                      toast.show(`Compte ${newStatus === 'SUSPENDED' ? 'suspendu' : 'réactivé'}.`);
                      setModal(null);
                      void window.location.reload();
                    })
                    .catch((e: any) => toast.show(e.message || 'Échec de la mise à jour du statut.', true));
                } catch (e: any) {
                  toast.show(e.message || 'Échec de la mise à jour du statut.', true);
                }
              }}
            />
          )}
          {modal === 'verify' && current.providerProfile && (
            <DecisionModal
              title="Décision de vérification professionnelle"
              description="Approuver, refuser ou demander des pièces pour ce compte transitaire."
              confirmLabel="Décider"
              reasonRequired
              danger
              onClose={() => setModal(null)}
              onConfirm={(r) => {
                try {
                  adminService
                    .decideProviderVerification({
                      userId: current.id,
                      status: 'APPROVED',
                      reason: r,
                    })
                    .then(() => {
                      toast.show('Compte approuvé.');
                      setModal(null);
                      void window.location.reload();
                    })
                    .catch((e: any) => toast.show(e.message || 'Échec de la décision.', true));
                } catch (e: any) {
                  toast.show(e.message || 'Échec de la décision.', true);
                }
              }}
            />
          )}
        </Modal>
      )}
      {toast.node}
    </>
  );
}

/** Nouveau mot de passe d'un utilisateur, saisi deux fois (support : compte bloqué ou oubli). */
function PasswordModal({ name, onSave, onClose }: {
  name: string; onSave: (password: string) => Promise<void>; onClose: () => void;
}) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const weak = password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password);
  const differs = password !== again;
  return (
    <Modal title="Changer le mot de passe" onClose={busy ? () => {} : onClose}>
      <p className="text-2" style={{ marginBottom: 12 }}>
        Compte : {name}. Ses sessions ouvertes seront fermées et le verrouillage levé.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (weak || differs || busy) return;
          setBusy(true);
          void onSave(password).finally(() => setBusy(false));
        }}
      >
        <div className="field">
          <label>Nouveau mot de passe (8 caractères, lettres et chiffres)</label>
          <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="field">
          <label>Confirmer le mot de passe</label>
          <input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          {again && differs && <span className="error-text">Les deux saisies sont différentes.</span>}
        </div>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Annuler</button>
          <button type="submit" className="btn" disabled={busy || weak || differs}>Enregistrer</button>
        </div>
      </form>
    </Modal>
  );
}
