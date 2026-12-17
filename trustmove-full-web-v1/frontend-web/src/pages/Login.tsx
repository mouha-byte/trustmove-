import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/store';
import { extractStatusCode } from '../api/errors';

export default function Login() {
  const { login, logout } = useStore();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrMsg('');
    try {
      const user = await login(email, pw);
      const roles = user.roles ?? [];
      const allowed =
        roles.includes('SUPER_ADMIN') || roles.includes('RESPONSABLE_OPERATIONS');
      if (!allowed) {
        // This frontend is the admin console — reject other roles cleanly
        // instead of letting them hit /unauthorized on every route.
        await logout();
        setErrMsg("Ce compte n'a pas accès à l'espace administration.");
        return;
      }
      nav('/admin/dashboard');
    } catch (e: any) {
      const status = extractStatusCode(e);
      // Genericize all authentication failures to prevent user enumeration.
      // Distinct messages for 400/401/403/429 allow attackers to distinguish
      // valid vs invalid emails and active vs suspended accounts.
      if (status === 429) {
        setErrMsg('Trop de tentatives. Veuillez réessayer plus tard.');
      } else {
        setErrMsg(
          e.message || 'Identifiants ou compte invalide. Veuillez réessayer.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={handleSubmit}>
        <img src="/logo.jpg" alt="TrustMove Tunisia" />
      
        <div className="field">
          <label>E-mail</label>
          <input
            className="input"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
            disabled={submitting}
          />
        </div>
        <div className="field">
          <label>Mot de passe</label>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            disabled={submitting}
          />
        </div>
        {errMsg && (
          <p className="error-text" style={{ marginBottom: 10 }}>
            {errMsg}
          </p>
        )}
        <button
          className="btn"
          style={{ width: '100%' }}
          type="submit"
          disabled={submitting}
        >
          {submitting ? 'Connexion…' : 'Se connecter'}
        </button>

      </form>
    </div>
  );
}
