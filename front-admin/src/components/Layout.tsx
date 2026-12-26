import { useEffect, useState } from 'react';
import { Suspense } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { BadgeCheck, CreditCard, FileText, LayoutDashboard, LogOut, Menu, Moon, ScrollText, Settings, Sun, Tag, Truck, Users, User, X } from 'lucide-react';
import { useStore } from '../store/store';

export default function Layout() {
  const { session, logout, hasRole } = useStore();
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem('tm_admin_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    try {
      localStorage.setItem('tm_admin_theme', dark ? 'dark' : 'light');
    } catch {
      /* ignore */
    }
  }, [dark]);

  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNavOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [navOpen]);

  const isSuperAdmin = hasRole('SUPER_ADMIN');
  const isAdminOrOps = hasRole('SUPER_ADMIN') || hasRole('RESPONSABLE_OPERATIONS');
  const isTransitaire = hasRole('TRANSITAIRE');

  const links = [
    { to: '/', label: 'Tableau de bord', icon: LayoutDashboard, end: true },
    { to: '/utilisateurs', label: 'Utilisateurs', icon: Users },
    { to: '/transitaires', label: 'Transitaires', icon: BadgeCheck },
    ...(isAdminOrOps
      ? [{ to: '/transits', label: 'Transits', icon: Truck }]
      : []),
    { to: '/demandes', label: 'Demandes', icon: FileText },
    { to: '/offres', label: 'Offres', icon: Tag },
    // « Paiements TrustMove » est réservé au SUPER_ADMIN.
    ...(isSuperAdmin
      ? [{ to: '/paiements', label: 'Paiements TrustMove', icon: CreditCard }]
      : []),
    ...(isTransitaire
      ? [{ to: '/profil', label: 'Profil professionnel', icon: User }]
      : []),
    { to: '/mon-profil', label: 'Mon profil', icon: User },
    ...(isSuperAdmin
      ? [
          { to: '/reglages', label: 'Réglages', icon: Settings },
          { to: '/journal', label: 'Journal d’audit', icon: ScrollText },
        ]
      : []),
  ];

  return (
    <div className="shell">
      {navOpen && <div className="nav-backdrop" onClick={() => setNavOpen(false)} />}
      <aside className={`sidebar ${navOpen ? 'open' : ''}`}>
        <div className="row between" style={{ marginBottom: 6 }}>
          <div className="brand" style={{ marginBottom: 0, flex: 1 }}><img src="/logo.jpg" alt="TrustMove Tunisia" /></div>
          <button className="nav-link nav-close" onClick={() => setNavOpen(false)} aria-label="Fermer le menu"><X size={18} /></button>
        </div>
        {links.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end} onClick={() => setNavOpen(false)} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            <l.icon size={18} />
            {l.label}
          </NavLink>
        ))}
        <div className="spacer" />
        <button className="nav-link" style={{ background: 'none', border: 0 }} onClick={() => { setNavOpen(false); logout(); }}><LogOut size={18} /> Se déconnecter</button>
      </aside>
      <div className="main">
        <header className="topbar">
          <button
            className="btn ghost sm nav-toggle"
            onClick={() => setNavOpen(true)}
            aria-label="Ouvrir le menu"
            aria-expanded={navOpen}
          >
            <Menu size={18} />
          </button>
          <strong>Administration TrustMove</strong>
          <div className="who">
            <button className="btn ghost sm" onClick={() => setDark(!dark)} aria-label="Changer de thème">{dark ? <Sun size={15} /> : <Moon size={15} />}</button>
            <span className="who-name">{session?.fullName || session?.email}</span>
          </div>
        </header>
        <main className="content">
          <Suspense fallback={<div style={{ padding: 40, textAlign: 'center' }}>Chargement de la page…</div>}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
