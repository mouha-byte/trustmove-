import { Link } from 'react-router-dom';

export default function Unauthorized() {
  return (
    <div className="login-wrap">
      <div className="login-card" style={{ textAlign: 'center', padding: 40 }}>
        <h2 style={{ textAlign: 'center', fontWeight: 800, marginBottom: 8 }}>
          Accès non autorisé
        </h2>
        <p className="text-2" style={{ textAlign: 'center', marginBottom: 24 }}>
          Votre compte ne dispose pas des permissions nécessaires pour accéder à cette page.
        </p>
        <Link to="/" className="btn" style={{ width: 'auto' }}>
          Retour au tableau de bord
        </Link>
      </div>
    </div>
  );
}
