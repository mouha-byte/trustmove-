import { useCallback, useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import { KV, Modal, PageHead, Badge, useToast } from '../components/ui';
import { userService } from '../services/user.service';
import { useStore } from '../store/store';
import type { AuthUser, UpdateMeInput } from '../api/api.types';
import { extractErrorMessage, extractStatusCode } from '../api/errors';
import { displayText, missingText } from '../lib/derive';

const LOCALES = [
  { value: 'fr', label: 'Français' },
  { value: 'ar', label: 'العربية' },
  { value: 'en', label: 'English' },
] as const;

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Administrateur',
  RESPONSABLE_OPERATIONS: 'Responsable Opérations',
  TRANSITAIRE: 'Transitaire',
  CLIENT: 'Client',
  TRANSPORTEUR: 'Transporteur',
};

const NAME_MAX = 100;

/** Date-only values (YYYY-MM-DD) must not shift a day through UTC parsing. */
function fmtDob(value: string | null | undefined): string {
  const s = displayText(value);
  if (!s) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString('fr-FR');
}

function initials(user: AuthUser | null): string {
  const src = user?.fullName || `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim() || user?.email || '?';
  const parts = src.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || '?';
}

export default function MyProfile() {
  const { session, refresh } = useStore();
  const toast = useToast();
  const [profile, setProfile] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setProfile(await userService.me());
    } catch (e) {
      setError(extractErrorMessage(e, 'Impossible de charger le profil.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const avatarUrl = profile?.avatarUrl ?? profile?.avatar_url ?? null;
  const dob = profile?.dateOfBirth ?? profile?.date_of_birth ?? null;
  const localeLabel = LOCALES.find((l) => l.value === (profile?.preferredLanguage ?? 'fr'))?.label
    ?? profile?.preferredLanguage ?? '—';
  // Backend contract: PATCH /users/me accepts name fields for CLIENT accounts
  // only; provider/admin names go through the verification workflow.
  const canEditNames = (profile?.role ?? session?.role) === 'CLIENT';

  return (
    <>
      <PageHead
        title="Mon profil"
        sub="Vos informations personnelles et votre compte"
        right={
          <button className="btn secondary" onClick={() => setEditOpen(true)} disabled={!profile}>
            <Pencil size={15} /> Modifier le profil
          </button>
        }
      />

      {loading ? (
        <div className="card muted" style={{ textAlign: 'center', padding: 40 }}>
          Chargement du profil…
        </div>
      ) : error || !profile ? (
        <div className="card notice warn" style={{ padding: 24 }}>
          {error || 'Profil introuvable.'}
          <div style={{ marginTop: 10 }}>
            <button className="btn secondary sm" onClick={() => void load()}>Réessayer</button>
          </div>
        </div>
      ) : (
        <>
          <div className="card">
            <div className="row" style={{ gap: 18, alignItems: 'center' }}>
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt="Photo de profil"
                  style={{ width: 72, height: 72, borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--border)' }}
                />
              ) : (
                <div
                  aria-hidden
                  style={{
                    width: 72, height: 72, borderRadius: '50%', flex: 'none',
                    background: 'var(--blue)', color: '#fff',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 26, fontWeight: 800,
                  }}
                >
                  {initials(profile)}
                </div>
              )}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 20, fontWeight: 800 }}>{missingText(profile.fullName, '—')}</div>
                <div className="muted" style={{ overflowWrap: 'break-word' }}>{profile.email}</div>
                <div className="row" style={{ marginTop: 6, gap: 8 }}>
                  {profile.phone && <span className="muted" dir="ltr">{profile.phone}</span>}
                  <Badge tone="blue">{ROLE_LABELS[profile.role] ?? profile.role}</Badge>
                </div>
              </div>
            </div>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <h3>Informations personnelles</h3>
            <KV k="Prénom">{missingText(profile.firstName)}</KV>
            <KV k="Nom">{missingText(profile.lastName)}</KV>
            <KV k="E-mail"><span dir="ltr">{profile.email}</span></KV>
            <KV k="Téléphone">{profile.phone ? <span dir="ltr">{profile.phone}</span> : 'Non renseigné'}</KV>
            <KV k="Date de naissance">{fmtDob(dob)}</KV>
            <KV k="Langue préférée">{localeLabel}</KV>
            <KV k="Photo de profil">{avatarUrl ? 'Présente' : 'Aucune'}</KV>
          </div>
        </>
      )}

      {editOpen && profile && (
        <EditProfileModal
          profile={profile}
          canEditNames={canEditNames}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setProfile(updated);
            setEditOpen(false);
            void refresh(); // resync session/topbar names
          }}
          toast={toast}
        />
      )}
      {toast.node}
    </>
  );
}

function EditProfileModal({
  profile,
  canEditNames,
  onClose,
  onSaved,
  toast,
}: {
  profile: AuthUser;
  canEditNames: boolean;
  onClose: () => void;
  onSaved: (u: AuthUser) => void;
  toast: ReturnType<typeof useToast>;
}) {
  const [firstName, setFirstName] = useState(profile.firstName ?? '');
  const [lastName, setLastName] = useState(profile.lastName ?? '');
  const [locale, setLocale] = useState<'fr' | 'ar' | 'en'>(
    (['fr', 'ar', 'en'] as const).includes(profile.preferredLanguage as any)
      ? (profile.preferredLanguage as 'fr' | 'ar' | 'en')
      : 'fr',
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (canEditNames) {
      if (!firstName.trim()) e.firstName = 'Le prénom est obligatoire.';
      else if (firstName.trim().length > NAME_MAX) e.firstName = `Maximum ${NAME_MAX} caractères.`;
      if (!lastName.trim()) e.lastName = 'Le nom est obligatoire.';
      else if (lastName.trim().length > NAME_MAX) e.lastName = `Maximum ${NAME_MAX} caractères.`;
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (busy || !validate()) return;
    setBusy(true);
    setServerError(null);
    // Strict allowlist — mirrors the PATCH /users/me backend contract.
    // No id/userId/role/status/security fields are ever sent.
    const payload: UpdateMeInput = { preferredLanguage: locale };
    if (canEditNames) {
      payload.firstName = firstName.trim();
      payload.lastName = lastName.trim();
    }
    try {
      const updated = await userService.updateMe(payload);
      toast.show('Profil mis à jour.');
      onSaved(updated);
    } catch (e) {
      const status = extractStatusCode(e);
      setServerError(
        status === 400
          ? extractErrorMessage(e, 'Certaines informations ne peuvent pas être modifiées ici.')
          : extractErrorMessage(e, 'Échec de la mise à jour du profil.'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Modifier le profil" onClose={() => { if (!busy) onClose(); }} maxWidth="560px">
      {serverError && <div className="notice warn" style={{ marginBottom: 14 }}>{serverError}</div>}

      <div className="grid cols-2">
        <div className="field">
          <label htmlFor="pf-first">Prénom</label>
          <input
            id="pf-first"
            className="input"
            value={firstName}
            maxLength={NAME_MAX}
            disabled={!canEditNames || busy}
            onChange={(e) => setFirstName(e.target.value)}
            dir="auto"
          />
          {errors.firstName && <span className="error-text">{errors.firstName}</span>}
        </div>
        <div className="field">
          <label htmlFor="pf-last">Nom</label>
          <input
            id="pf-last"
            className="input"
            value={lastName}
            maxLength={NAME_MAX}
            disabled={!canEditNames || busy}
            onChange={(e) => setLastName(e.target.value)}
            dir="auto"
          />
          {errors.lastName && <span className="error-text">{errors.lastName}</span>}
        </div>
      </div>
      {!canEditNames && (
        <p className="hint" style={{ marginTop: -6 }}>
          Le nom et le prénom sont gérés par le workflow de vérification du compte et ne peuvent pas être modifiés ici.
        </p>
      )}

      <div className="field">
        <label htmlFor="pf-locale">Langue préférée</label>
        <select
          id="pf-locale"
          className="select"
          value={locale}
          disabled={busy}
          onChange={(e) => setLocale(e.target.value as 'fr' | 'ar' | 'en')}
        >
          {LOCALES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
        </select>
      </div>

      <div className="grid cols-2">
        <div className="field">
          <label>E-mail</label>
          <input className="input" value={profile.email} disabled dir="ltr" />
        </div>
        <div className="field">
          <label>Téléphone</label>
          <input className="input" value={profile.phone ?? ''} disabled dir="ltr" placeholder="Non renseigné" />
        </div>
      </div>
      <p className="hint" style={{ marginTop: -8 }}>
        L'e-mail et le numéro de téléphone ne peuvent être modifiés que via le workflow de vérification (OTP).
        {profile.dateOfBirth || profile.date_of_birth
          ? ` Date de naissance : ${fmtDob(profile.dateOfBirth ?? profile.date_of_birth)} (non modifiable ici).`
          : ''}
        {' '}La photo de profil ne peut pas encore être téléversée (fonction backend à venir).
      </p>

      <div className="actions">
        <button className="btn ghost" disabled={busy} onClick={onClose}>Annuler</button>
        <button className="btn" disabled={busy} onClick={() => void handleSave()}>
          {busy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </Modal>
  );
}
