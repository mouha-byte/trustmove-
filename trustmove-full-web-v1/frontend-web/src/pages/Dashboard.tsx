import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/store';
import {
  PageHead,
  Stat,
  VerifBadge,
  RequestBadge,
  Badge,
  Empty,
} from '../components/ui';
import { fmtDateTime, fmtMoney, requestState, currentStep } from '../lib/derive';
import type { RequestState } from '../types';
import { transitService } from '../services/transit.service';
import { offerService } from '../services/offer.service';
import { notificationService } from '../services/notification.service';
import { adminService } from '../services/admin.service';

export default function Dashboard() {
  const { session, hasRole, validateSession } = useStore();
  const isSuperAdmin = hasRole('SUPER_ADMIN');
  const isOps = hasRole('RESPONSABLE_OPERATIONS');
  const isAdminOrOps = isSuperAdmin || isOps;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // RESPONSABLE_OPERATIONS / SUPER_ADMIN operational data
  const [users, setUsers] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [offers, setOffers] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);

  // Depend on the session's stable identity (id + roles), not the object
  // reference: re-validation and token refresh replace the session object
  // with an identical-identity one, which must not refetch the dashboard.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const sessionKey = session
    ? `${session.id}:${session.role ?? ''}:${(session.roles ?? []).join(',')}`
    : null;

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const currentSession = sessionRef.current;
      setLoading(true);
      setError(null);
      try {
        if (currentSession?.role === 'CLIENT') {
          // Client dashboard: load own requests and offers in parallel
          const [rRes, oRes, nRes] = await Promise.allSettled([
            transitService.list(),
            offerService.list(),
            notificationService.list(),
          ]);
          if (mounted) {
            let clientRequests: any[] = [];
            if (rRes.status === 'fulfilled') {
              clientRequests = rRes.value.filter((r: any) => r.client_id === currentSession?.id);
              setRequests(clientRequests);
            }
            if (oRes.status === 'fulfilled') {
              const myReqIds = clientRequests.map((r: any) => r.id);
              setOffers(oRes.value.filter((o: any) => myReqIds.includes(o.requestId)));
            }
            if (nRes.status === 'fulfilled') setNotifications(nRes.value);
          }
        } else if (isAdminOrOps) {
          await validateSession(currentSession ?? undefined);
          const data = await adminService.dashboard();
          if (mounted) {
            setUsers(data.users ?? []);
            setRequests(data.requests ?? []);
            setOffers(data.offers ?? []);
            setPayments(data.payments ?? []);
            setNotifications(data.notifications ?? []);
          }
        }
      } catch (e: any) {
        if (mounted) setError(e.message || 'Erreur de chargement du tableau de bord.');
      } finally {
        if (mounted) setLoading(false);
      }

    };
    load();
    return () => { mounted = false; };
  }, [sessionKey, isSuperAdmin, isOps, isAdminOrOps, validateSession]);

  if (loading) {
    return (
      <>
        <PageHead title="Tableau de bord" sub="Chargement…" />
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          Chargement des données…
        </div>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHead title="Tableau de bord" sub="Vue d'ensemble de la plateforme TrustMove" />
        <div className="card notice warn" style={{ padding: 24 }}>{error}</div>
      </>
    );
  }

  // ADMIN / OPERATIONS dashboard view — derived stats
  const pros = users.filter((u: any) => u.role === 'TRANSITAIRE' && u.providerProfile);
  const clients = users.filter((u: any) => u.role === 'CLIENT');
  const pendingVerification = pros.filter((u: any) =>
    u.providerProfile?.verification_status === 'PENDING' ||
    u.providerProfile?.verification_status === 'incomplete',
  ).length;
  const approvedPros = pros.filter((u: any) => u.providerProfile?.verification_status === 'APPROVED').length;
  const rejectedPros = pros.filter((u: any) => u.providerProfile?.verification_status === 'REJECTED').length;
  const suspendedPros = pros.filter((u: any) => u.providerProfile?.verification_status === 'SUSPENDED').length;

  const selectedOffers = offers.filter((o: any) => o.status === 'selected').length;
  const pendingOffers = offers.filter((o: any) => o.status === 'pending').length;
  const rejectedOffers = offers.filter((o: any) => o.status === 'rejected').length;

  const paidPayments = payments.filter((p: any) => p.payment_status === 'COMPLETED' || p.payment);
  const pendingPayments = payments.filter((p: any) => (p.selected_offer_id && !p.payment) || p.payment_status === 'PENDING');
  const collected = paidPayments.reduce((a: number, r: any) => a + (r.payment?.amount ?? r.amount ?? 0), 0);

  const suspendedUsers = users.filter((u: any) => u.status === 'SUSPENDED' || u.status === 'DISABLED').length;

  const pendingPros = pros.filter((u: any) =>
    u.providerProfile?.verification_status === 'PENDING' ||
    u.providerProfile?.verification_status === 'incomplete',
  );

  // CLIENT dashboard view
  if (session?.role === 'CLIENT') {
    const myRequests = requests.filter((r: any) => r.client_id === session.id || r.clientId === session.id);
    const myOffers = offers.filter((o: any) => o.requestId && myRequests.some((r: any) => r.id === o.requestId));
    const states = myRequests.map((r: any) => requestState(r, myOffers.filter((o: any) => o.requestId === r.id)));
    const count = (s: RequestState) => states.filter((x) => x === s).length;

    return (
      <>
        <PageHead title="Tableau de bord client" sub="Vos demandes et suivi opérationnel" />
        <div className="grid cols-4">
          <Stat label="Mes demandes" value={myRequests.length} />
          <Stat label="En attente d'offres" value={count('awaiting')} tone="var(--warn)" />
          <Stat label="Offres reçues" value={count('hasOffers')} tone="var(--blue)" />
          <Stat label="En cours / terminées" value={count('inProgress') + count('completed')} tone="var(--ok)" />
        </div>
        <div className="card" style={{ marginTop: 16 }}>
          <div className="row between"><h3>Mes demandes récentes</h3><Link to="/demandes">Tout voir</Link></div>
          {myRequests.length === 0 && <Empty text="Aucune demande enregistrée." />}
          <div className="table-wrap">
            <table>
              <thead><tr><th>Référence</th><th>Marchandise</th><th>État</th><th>Offres</th><th>Étape</th></tr></thead>
              <tbody>
                {myRequests.slice(0, 8).map((r: any) => {
                  const st = requestState(r, myOffers.filter((o: any) => o.requestId === r.id));
                  const offCount = myOffers.filter((o: any) => o.requestId === r.id).length;
                  return (
                    <tr
                      key={r.id}
                      className="click"
                      tabIndex={0}
                      onClick={() => (r.id ? window.location.assign(`/demandes/${r.id}`) : null)}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && r.id) {
                          e.preventDefault();
                          window.location.assign(`/demandes/${r.id}`);
                        }
                      }}
                    >
                      <td><b>{r.reference_number || r.ref}</b></td>
                      <td>{r.goods_description || r.description}</td>
                      <td><RequestBadge s={st} /></td>
                      <td>{offCount}</td>
                      <td>{r.selected_offer_id ? `${currentStep(r as any)}/11` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        {notifications.length > 0 && (
          <div className="card" style={{ marginTop: 16 }}>
            <h3>Notifications</h3>
            <div className="stack">
              {notifications.slice(0, 5).map((n: any) => (
                <div key={n.id} className="row between">
                  <span>{n.title || n.content}</span>
                  <span className="muted">{fmtDateTime(n.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </>
    );
  }

  // ADMIN / OPERATIONS dashboard view
  return (
    <>
      <PageHead
        title={isSuperAdmin ? 'Tableau de bord administrateur' : 'Tableau de bord opérations'}
        sub={isSuperAdmin
          ? 'Vue globale de la plateforme TrustMove — statistiques et activité administrative'
          : 'Vue opérationnelle — vérification des professionnels, demandes et offres'}
      />
      <div className="grid cols-4">
        <Stat label="Utilisateurs totaux" value={users.length} />
        <Stat label="Clients" value={clients.length} />
        <Stat label="Professionnels" value={pros.length} />
        <Stat label="À vérifier" value={pendingVerification} tone="var(--warn)" />
      </div>
      <div className="grid cols-4" style={{ marginTop: 12 }}>
        <Stat label="Approuvés" value={approvedPros} tone="var(--ok)" />
        <Stat label="Refusés" value={rejectedPros} tone="var(--danger)" />
        <Stat label="Suspendus" value={suspendedPros + suspendedUsers} tone="var(--danger)" />
        <Stat label="Demandes" value={requests.length} />
      </div>
      <div className="grid cols-4" style={{ marginTop: 12 }}>
        <Stat label="Offres en attente" value={pendingOffers} tone="var(--warn)" />
        <Stat label="Offres choisies" value={selectedOffers} tone="var(--ok)" />
        <Stat label="Offres refusées" value={rejectedOffers} tone="var(--danger)" />
        {isSuperAdmin && (
          <Stat label="Redevances encaissées" value={`${fmtMoney(collected)} DT`} tone="var(--ok)" />
        )}
      </div>

      <div className={isSuperAdmin ? 'grid cols-2' : 'stack'} style={{ marginTop: 16 }}>
        <div className="card">
          <div className="row between"><h3>Professionnels en attente de vérification</h3><Link to="/transitaires?f=PENDING">Tout voir</Link></div>
          {pendingVerification === 0 ? (
            <p className="muted">Aucun compte en attente.</p>
          ) : (
            <div className="stack">
              {pendingPros.slice(0, 6).map((u: any) => (
                <div key={u.id} className="row between">
                  <Link to={`/transitaires/${u.id}`} className="row between" style={{ color: 'inherit', flex: 1 }}>
                    <span><b>{u.providerProfile?.trade_name || u.fullName}</b><br /><span className="muted">{u.email}</span></span>
                    <VerifBadge v={(u.providerProfile?.verification_status ?? 'pending') as any} />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
        {isSuperAdmin && (
        <div className="card">
          <div className="row between"><h3>Dossiers en attente de paiement (étape 7)</h3><Link to="/paiements">Paiements</Link></div>
          {pendingPayments.length === 0 ? (
            <p className="muted">Aucun dossier en attente de paiement.</p>
          ) : (
            <div className="stack">
              {pendingPayments.slice(0, 6).map((r: any) => (
                <div key={r.id} className="row between">
                  <Link to={`/demandes/${r.id}`} className="row between" style={{ color: 'inherit', flex: 1 }}>
                    <span><b>{r.reference_number || r.ref}</b><br /><span className="muted">{r.goods_description || r.description}</span></span>
                    <Badge tone="warn">À encaisser</Badge>
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
        )}
      </div>

      {!isSuperAdmin && isOps && (
        <div className="card notice info" style={{ marginTop: 16, padding: 24 }}>
          <h3 style={{ marginTop: 0 }}>Espace opérations — fonctionnalités disponibles</h3>
          <ul className="text-2" style={{ margin: '8px 0 0', paddingInlineStart: 18 }}>
            <li>Vérification et approbation des comptes transitaire</li>
            <li>Suivi des demandes et offres</li>
            <li>Surveillance des dossiers d'exécution</li>
          </ul>
          <p className="hint" style={{ marginTop: 10 }}>
            Les réglages globaux et la gestion des rôles sont réservés au SUPER_ADMIN.
          </p>
        </div>
      )}
    </>
  );
}
