import { lazy } from 'react';
import { generatePath, Navigate, useParams, type RouteObject } from 'react-router-dom';
import { useStore } from './store/store';
import Layout from './components/Layout';
import RequireRole, { type RouteAccess } from './components/RequireRole';
import Login from './pages/Login';
import Unauthorized from './pages/Unauthorized';
import { ErrorBoundary } from './components/ErrorBoundary';
import SegmentedRoutes from './routing/SegmentedRoutes';

const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.default })));
const Users = lazy(() => import('./pages/Users').then((m) => ({ default: m.default })));
const TransitairesList = lazy(() => import('./pages/Transitaires').then((m) => ({ default: m.TransitairesList })));
const TransitaireDetail = lazy(() => import('./pages/Transitaires').then((m) => ({ default: m.TransitaireDetail })));
const TransitsList = lazy(() => import('./pages/Transits').then((m) => ({ default: m.TransitsList })));
const TransitDetail = lazy(() => import('./pages/TransitDetail').then((m) => ({ default: m.TransitDetail })));
const RequestsList = lazy(() => import('./pages/Requests').then((m) => ({ default: m.RequestsList })));
const RequestDetail = lazy(() => import('./pages/Requests').then((m) => ({ default: m.RequestDetail })));
const Offers = lazy(() => import('./pages/Offers').then((m) => ({ default: m.default })));
const Payments = lazy(() => import('./pages/Payments').then((m) => ({ default: m.default })));
const AuditLog = lazy(() => import('./pages/AuditLog'));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.default })));
const ProviderProfile = lazy(() => import('./pages/ProviderProfile').then((m) => ({ default: m.default })));
const MyProfile = lazy(() => import('./pages/MyProfile').then((m) => ({ default: m.default })));

const ADMIN_ROLES = ['SUPER_ADMIN', 'RESPONSABLE_OPERATIONS'] as const;

/**
 * Route handle flagging elements that redirect elsewhere. SegmentedRoutes
 * must not append its cosmetic segment to these paths: the redirect's
 * <Navigate> effect and the segment-append effect fire in the same commit
 * (children before parents), so appending with the stale location would
 * overwrite the redirect and leave a blank page.
 */
const SEGMENT_SKIP_HANDLE = { skipSegment: true } as const;

/**
 * Route protection wrapper: validates the session against the backend
 * on every protected-route entry, then enforces role-based access.
 */
const Protected = ({ element, allowedRoles }: { element: React.ReactNode; allowedRoles?: readonly RouteAccess[] }) => (
  <RequireRole allowedRoles={allowedRoles}>
    {element}
  </RequireRole>
);

/**
 * Redirect from legacy (non-prefixed) URLs to the /admin/ canonical path.
 * Preserves query params and hash via Navigate replace.
 */
const LegacyRedirect = ({ to }: { to: string }) => {
  const params = useParams();
  return <Navigate to={generatePath(to, params)} replace />;
};

/** Legacy (non-prefixed) paths shared by both route trees. */
const legacyRedirects: RouteObject[] = [
  { path: 'utilisateurs', element: <LegacyRedirect to="/admin/users" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'transitaires', element: <LegacyRedirect to="/admin/transitaires" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'transitaires/:id', element: <LegacyRedirect to="/admin/transitaires/:id" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'demandes', element: <LegacyRedirect to="/admin/requests" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'demandes/:id', element: <LegacyRedirect to="/admin/requests/:id" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'transits', element: <LegacyRedirect to="/admin/transits" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'transits/:id', element: <LegacyRedirect to="/admin/transits/:id" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'offres', element: <LegacyRedirect to="/admin/offers" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'paiements', element: <LegacyRedirect to="/admin/payments" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'reglages', element: <LegacyRedirect to="/admin/settings" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'journal', element: <LegacyRedirect to="/admin/audit" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'mon-profil', element: <LegacyRedirect to="/admin/mon-profil" />, handle: SEGMENT_SKIP_HANDLE },
  { path: 'profil', element: <LegacyRedirect to="/admin/profil" />, handle: SEGMENT_SKIP_HANDLE },
];

/**
 * Route table for unauthenticated visitors: login plus the legacy redirects
 * (they resolve to canonical paths that RequireRole then guards).
 */
const publicRoutes: RouteObject[] = [
  { path: 'admin/login', element: <Login /> },
  { path: 'login', element: <Navigate to="/admin/login" replace />, handle: SEGMENT_SKIP_HANDLE },
  { path: '/', element: <Navigate to="/admin/login" replace />, handle: SEGMENT_SKIP_HANDLE },
  ...legacyRedirects,
  { path: '*', element: <Navigate to="/admin/login" replace /> },
];

/**
 * Route table for authenticated sessions. Canonical /admin/ paths first,
 * then the legacy redirects, then the catch-all — identical matching order
 * to the previous <Routes> trees.
 */
const authenticatedRoutes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { path: 'admin', element: <Navigate to="/admin/dashboard" replace />, handle: SEGMENT_SKIP_HANDLE },
      {
        path: 'admin/dashboard',
        element: <Protected element={<Dashboard />} allowedRoles={ADMIN_ROLES} />,
      },
      {
        path: 'admin/users',
        element: <Protected element={<Users />} allowedRoles={ADMIN_ROLES} />,
      },
      {
        path: 'admin/transitaires',
        element: <Protected element={<TransitairesList />} allowedRoles={ADMIN_ROLES} />,
      },
      {
        path: 'admin/transitaires/:id',
        element: <Protected element={<TransitaireDetail />} allowedRoles={ADMIN_ROLES} />,
      },
      {
        path: 'admin/requests',
        element: <Protected element={<RequestsList />} allowedRoles={ADMIN_ROLES} />,
      },
      {
        path: 'admin/requests/:id',
        element: <Protected element={<RequestDetail />} allowedRoles={ADMIN_ROLES} />,
      },
      {
        path: 'admin/transits',
        element: <Protected element={<TransitsList />} allowedRoles={ADMIN_ROLES} />,
      },
      {
        path: 'admin/transits/:id',
        element: <Protected element={<TransitDetail />} allowedRoles={ADMIN_ROLES} />,
      },
      {
        path: 'admin/offers',
        element: <Protected element={<Offers />} allowedRoles={ADMIN_ROLES} />,
      },
      {
        path: 'admin/payments',
        element: <Protected element={<Payments />} allowedRoles={['SUPER_ADMIN']} />,
      },
      {
        path: 'admin/settings',
        element: <Protected element={<SettingsPage />} allowedRoles={['SUPER_ADMIN']} />,
      },
      {
        path: 'admin/audit',
        element: <Protected element={<AuditLog />} allowedRoles={['SUPER_ADMIN']} />,
      },
      {
        path: 'admin/mon-profil',
        element: <Protected element={<MyProfile />} allowedRoles={['AUTHENTICATED']} />,
      },
      {
        path: 'admin/profil',
        element: <Protected element={<ProviderProfile />} allowedRoles={['TRANSITAIRE']} />,
      },
      { path: 'admin/unauthorized', element: <Unauthorized /> },
      ...legacyRedirects,
      { path: 'unauthorized', element: <Navigate to="/admin/unauthorized" replace />, handle: SEGMENT_SKIP_HANDLE },
      { path: '*', element: <Navigate to="/admin/dashboard" replace /> },
    ],
  },
];

export default function App() {
  const { session, loading } = useStore();
  if (loading) {
    return (
      <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center' }}>
        Chargement de la session…
      </div>
    );
  }

  // Unauthenticated: only login + legacy redirects are reachable.
  // Authenticated: the full admin console. Both trees are matched by
  // SegmentedRoutes, which transparently handles the /<segment> suffix.
  const routes = session ? authenticatedRoutes : publicRoutes;

  return (
    <ErrorBoundary>
      <SegmentedRoutes routes={routes} />
    </ErrorBoundary>
  );
}
