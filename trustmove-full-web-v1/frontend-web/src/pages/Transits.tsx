import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useStore } from '../store/store';
import {
  Badge,
  Empty,
  PageHead,
  SearchBox,
  Tabs,
} from '../components/ui';
import { fmtDate, fmtMoney } from '../lib/derive';
import { transitService } from '../services/transit.service';
import type { Transit } from '../api/api.types';

export type TransitStatus = 'all' | 'pending_offers' | 'has_offers' | 'in_progress' | 'completed' | 'cancelled';

export function TransitsList() {
  const { session, hasRole } = useStore();
  const isSuperAdmin = hasRole('SUPER_ADMIN');
  const isOps = hasRole('RESPONSABLE_OPERATIONS');
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [f, setF] = useState<TransitStatus>('all');
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<Transit[]>([]);
  const [error, setError] = useState<string | null>(null);

  const statuses: { id: TransitStatus; label: string }[] = [
    { id: 'all', label: 'Tous' },
    { id: 'pending_offers', label: 'En attente d\'offres' },
    { id: 'has_offers', label: 'Offres reçues' },
    { id: 'in_progress', label: 'En cours' },
    { id: 'completed', label: 'Terminées' },
    { id: 'cancelled', label: 'Annulées' },
  ];

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await transitService.list();
        if (!mounted) return;
        setRows(data);
      } catch (e: any) {
        if (!mounted) return;
        const statusCode = e.statusCode;
        if (statusCode === 403) {
          setError('Accès refusé : votre rôle ne permet pas de consulter la liste des transits.');
        } else if (statusCode === 401) {
          setError('Session expirée. Veuillez vous reconnecter.');
        } else if (statusCode === 404) {
          setError('Aucun transit trouvé.');
        } else if (statusCode === 500) {
          setError('Erreur serveur. Veuillez réessayer plus tard.');
        } else {
          setError(e.message || 'Impossible de charger les transits.');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    return () => { mounted = false; };
  }, []);

  const count = (s: string) =>
    rows.filter((r) => r.status === s).length;

  const list = rows.filter((r) => {
    const matchStatus = f === 'all' || r.status === f;
    const matchQuery =
      `${r.reference_number ?? r.ref ?? ''} ${r.goods_description ?? ''} ${r.origin_address ?? ''} ${r.destination_address ?? ''}`.toLowerCase().includes(q.toLowerCase());
    return matchStatus && matchQuery;
  });

  if (loading) {
    return (
      <>
        <PageHead title="Transits" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement des transits…
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHead title="Transits" sub="Liste des demandes de transit (opérations)" />
        <div className="card notice warn" style={{ padding: 24 }}>{error}</div>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="Transits"
        sub="Demandes de transit, statuts, dossiers d'exécution et paiements"
        right={<SearchBox value={q} onChange={setQ} placeholder="Référence, marchandise, origine, destination…" />}
      />
      <Tabs
        value={f}
        onChange={setF}
        items={statuses.map((s) => ({
          id: s.id,
          label: s.label,
          count: s.id === 'all' ? rows.length : count(s.id),
        }))}
      />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Référence</th>
              <th>Client</th>
              <th>Marchandise</th>
              <th>Trajet</th>
              <th>Valeur</th>
              <th>État</th>
              <th>Offres</th>
              <th>Paiement</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr
                key={r.id}
                className="click"
                tabIndex={0}
                onClick={() => nav(`/admin/transits/${r.id}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    nav(`/admin/transits/${r.id}`);
                  }
                }}
              >
                <td>
                  <b>{r.reference_number ?? r.ref ?? '—'}</b>
                  <div className="muted">{fmtDate(r.created_at)}</div>
                </td>
                <td>{r.client?.name ?? '—'}</td>
                <td>{r.goods_description ?? '—'}</td>
                <td>{r.origin_address ?? '—'} ➔ {r.destination_address ?? '—'}</td>
                <td>{fmtMoney(r.commercial_value ?? 0)} {r.currency ?? 'TND'}</td>
                <td>
                  <Badge
                    tone={r.status === 'completed' ? 'ok' : r.status === 'in_progress' || r.status === 'has_offers' ? 'blue' : r.status === 'pending_offers' ? 'warn' : 'muted'}
                  >
                    {r.status === 'pending_offers' ? 'En attente offres' : r.status === 'has_offers' ? 'Offres reçues' : r.status === 'in_progress' ? 'En cours' : r.status === 'completed' ? 'Terminée' : r.status === 'cancelled' ? 'Annulée' : r.status}
                  </Badge>
                </td>
                <td>{(r.offers ?? []).length}</td>
                <td>
                  {r.payment?.status === 'succeeded' ? (
                    <Badge tone="ok">Payé</Badge>
                  ) : r.payment?.status === 'pending' || r.payment?.status === 'processing' ? (
                    <Badge tone="warn">En attente</Badge>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  <Link to={`/transits/${r.id}`} className="btn secondary sm">Détails</Link>
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr>
                <td colSpan={9}>
                  <Empty text="Aucun transit." />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!isSuperAdmin && isOps && (
        <div className="card notice info" style={{ marginTop: 16, padding: 24 }}>
          <h3 style={{ marginTop: 0 }}>Espace opérations — transits</h3>
          <ul className="text-2" style={{ margin: '8px 0 0', paddingInlineStart: 18 }}>
            <li>Consultez tous les transits de la plateforme.</li>
            <li>Ouvrez le détail pour voir le dossier d'exécution, les offres et les prestataires éligibles.</li>
            <li>Les réglages globaux sont réservés au SUPER_ADMIN.</li>
          </ul>
        </div>
      )}

      {session && !isSuperAdmin && !isOps && (
        <div className="card notice warn" style={{ marginTop: 16, padding: 24 }}>
          <h3 style={{ marginTop: 0 }}>Accès limité</h3>
          <p>Votre rôle ({session.role}) ne donne pas accès à l'espace opérations des transits.</p>
        </div>
      )}
    </>
  );
}
