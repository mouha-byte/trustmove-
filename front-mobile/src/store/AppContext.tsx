import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { OneSignal } from 'react-native-onesignal';
import type { GoogleLoginInput, GoogleProfile } from '../api/realApi';
import { ApiError, apiClient as api } from '../api';
import { loadPlaces } from '../data/places';
import type { ApiClient, OfferInput, ProProfileInput, ProfileUpdateInput, RegisterInput, RequestInput, StepInput } from '../api/client';
import type { AppNotification, Offer, PublicUser, Settings, TransitRequest } from '../types';
import { DEFAULT_SETTINGS, ONESIGNAL_APP_ID } from '../config/features';

OneSignal.initialize(ONESIGNAL_APP_ID);

// ── Types ────────────────────────────────────────────────────────────────

interface AuthState {
  user: PublicUser | null;
  ready: boolean;
  login: (identifier: string, password: string) => Promise<PublicUser>;
  loginWithGoogle: (input: GoogleLoginInput) => Promise<GoogleProfile | null>;
  requestRegisterCode: ApiClient['requestRegisterCode'];
  register: (i: RegisterInput) => Promise<PublicUser>;
  logout: () => Promise<void>;
  forgotPassword: (email: string) => Promise<{ challengeId: string }>;
  verifyResetOtp: (email: string, otp: string, challengeId: string) => Promise<{ resetToken: string }>;
  resetPassword: (email: string, resetToken: string, newPassword: string) => Promise<void>;
  resendResetOtp: (email: string) => Promise<{ challengeId: string }>;
  refreshAuth: () => Promise<void>;
  updateProfile: (i: ProfileUpdateInput) => Promise<PublicUser>;
}

interface DataState {
  requests: TransitRequest[];
  offers: Offer[];
  available: TransitRequest[];
  notifications: AppNotification[];
  unread: number;
  settings: Settings;
  dataLoading: boolean;
  dataError: string | null;
  refreshData: () => Promise<void>;
}

interface ActionsState {
  submitPro: (i: ProProfileInput) => Promise<void>;
  createRequest: (i: RequestInput) => Promise<TransitRequest>;
  chooseOffer: (offerId: string) => Promise<void>;
  createFeePayment: (requestId: string) => Promise<{ paymentId: string; amount: number; redirectUrl: string; paid?: boolean }>;
  confirmFeePayment: (paymentId: string) => Promise<void>;
  createOffer: (requestId: string, i: OfferInput) => Promise<void>;
  updateStep: (requestId: string, stepId: number, i: StepInput) => Promise<void>;
  markNotificationsRead: () => Promise<void>;
  devApprove: (status: 'approved' | 'incomplete' | 'rejected' | 'suspended') => Promise<void>;
  devGenerateOffers: (requestId: string) => Promise<void>;
  devReset: () => Promise<void>;
}

// ── Contexts ─────────────────────────────────────────────────────────────

const AuthCtx = createContext<AuthState | null>(null);
const DataCtx = createContext<DataState | null>(null);
const ActionsCtx = createContext<ActionsState | null>(null);

function errorCode(error: unknown): string {
  return error instanceof ApiError ? error.code : 'generic';
}

// ── Selectors for fine-grained subscriptions ────────────────────────────

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth must be used inside AppProvider');
  return ctx;
}

export function useData(): DataState {
  const ctx = useContext(DataCtx);
  if (!ctx) throw new Error('useData must be used inside AppProvider');
  return ctx;
}

export function useActions(): ActionsState {
  const ctx = useContext(ActionsCtx);
  if (!ctx) throw new Error('useActions must be used inside AppProvider');
  return ctx;
}

// Backward compatibility
export function useApp() {
  const auth = useAuth();
  const data = useData();
  const actions = useActions();
  return { ...auth, ...data, ...actions };
}

// ── Provider ─────────────────────────────────────────────────────────────

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [ready, setReady] = useState(false);
  const [requests, setRequests] = useState<TransitRequest[]>([]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [available, setAvailable] = useState<TransitRequest[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const loadData = useCallback(async (u: PublicUser | null) => {
    if (!u) {
      setRequests([]); setOffers([]); setAvailable([]); setNotifications([]);
      setDataError(null);
      setDataLoading(false);
      return;
    }
    setDataLoading(true);
    setDataError(null);
    try {
      const isClient = u.role === 'client';
      // Dashboard data and notifications are independent — fetch them in
      // parallel instead of paying two sequential round trips.
      const dataPromise = isClient ? api.listClientRequests(u.id) : api.listProData(u.id);
      const notificationsPromise = api.listNotifications(u.id);
      const d = (await dataPromise) as {
        requests: TransitRequest[];
        offers: Offer[];
        available?: TransitRequest[];
      };
      setRequests(d.requests); setOffers(d.offers);
      setAvailable(d.available ?? []);
      setNotifications(await notificationsPromise);
    } catch (error) {
      setDataError(errorCode(error));
      throw error;
    } finally {
      setDataLoading(false);
    }
  }, []);

  // Links this phone to the signed-in user, so the server can push to them.
  const userId = user?.id;
  useEffect(() => {
    if (!ready) return;
    if (!userId) { OneSignal.logout(); return; }
    OneSignal.login(userId);
    void OneSignal.Notifications.requestPermission(false);
  }, [ready, userId]);

  const refreshAuth = useCallback(async () => {
    const s = await api.getSession();
    setUser(s.user);
    setSettings(s.settings);
  }, []);

  const refreshData = useCallback(async () => {
    if (!user) {
      await loadData(null);
      return;
    }
    await loadData(user);
  }, [user, loadData]);

  const refreshAll = useCallback(async () => {
    const session = await api.getSession();
    setUser(session.user);
    setSettings(session.settings);
    try {
      await loadData(session.user);
    } catch {
      // Keep the authenticated shell available; dataError exposes a retry state to the user.
    }
  }, [loadData]);

  // Initial load. The app opens from what is already on the device (cached
  // profile + last settings) without waiting for the network; the server then
  // confirms the session in the background (logged out if the token was
  // revoked, profile refreshed otherwise). The splash waits for the network
  // only when a token exists but no profile was cached yet.
  useEffect(() => {
    let mounted = true;
    void loadPlaces();
    void (async () => {
      const local = await api.getCachedSession().catch(() => null);
      if (!mounted) return;
      if (local) {
        setSettings(local.settings);
        if (local.user) {
          setUser(local.user);
          // Start loading the dashboard right away, in parallel with the
          // server's confirmation of the session.
          loadData(local.user).catch(() => undefined);
        }
        if (local.user || !local.hasToken) setReady(true);
      }
      try {
        const session = await api.getSession();
        if (!mounted) return;
        setUser(session.user);
        setSettings(session.settings);
        // Fire-and-forget: data screens expose their own loading state. Skip
        // it when the same user's data is already loading from the cache.
        if (!session.user) {
          if (local?.user) void loadData(null);
        } else if (session.user.id !== local?.user?.id) {
          loadData(session.user).catch(() => undefined);
        }
      } catch (error) {
        if (!mounted) return;
        // Offline or server unreachable: keep the cached profile usable.
        if (__DEV__) console.warn('[app] session restore failed', errorCode(error));
      } finally {
        if (mounted) setReady(true);
      }
    })();
    return () => { mounted = false; };
  }, [loadData]);

  const need = useCallback(() => {
    if (!user) throw new ApiError('forbidden');
    return user;
  }, [user]);

  // ── Auth Actions ──────────────────────────────────────────────────────
  // api.login/api.register already resolve the FULL profile (one
  // GET /users/me inside realApi). Apply it immediately so the authenticated
  // shell renders without waiting on settings or dashboard data; both load
  // in the background exactly like the cold-start session restore.
  const applyAuthenticatedUser = useCallback((u: PublicUser) => {
    setUser(u);
    // Dashboard data and the full profile/settings load in parallel, in the
    // background: the authenticated shell is shown immediately.
    loadData(u).catch(() => undefined);
    void api.getSession()
      .then((session) => {
        setSettings(session.settings);
        if (session.user?.id === u.id) setUser(session.user);
      })
      .catch(() => undefined);
  }, [loadData]);

  const login = useCallback(async (id: string, pw: string) => {
    const u = await api.login(id, pw);
    applyAuthenticatedUser(u);
    return u;
  }, [applyAuthenticatedUser]);

  /** Returns the profile to complete for a new Google account, null once signed in. */
  const loginWithGoogle = useCallback(async (input: GoogleLoginInput) => {
    const res = await api.googleLogin(input);
    if ('needsProfile' in res) return res;
    applyAuthenticatedUser(res);
    return null;
  }, [applyAuthenticatedUser]);

  const register = useCallback(async (i: RegisterInput) => {
    const u = await api.register(i);
    applyAuthenticatedUser(u);
    return u;
  }, [applyAuthenticatedUser]);

  const logout = useCallback(async () => {
    // api.logout clears tokens locally and fires the backend revocation
    // without awaiting it — local state is dropped immediately.
    await api.logout();
    setUser(null);
    void loadData(null);
    // Public settings refresh in the background; the auth stack must not
    // wait on it.
    void api.getSession().then((s) => setSettings(s.settings)).catch(() => undefined);
  }, [loadData]);

  const requestRegisterCode = useCallback<ApiClient['requestRegisterCode']>((i) => api.requestRegisterCode(i), []);
  const forgotPassword = useCallback(async (email: string) => api.forgotPassword(email), []);
  const verifyResetOtp = useCallback(async (email: string, otp: string, challengeId: string) => api.verifyResetOtp(email, otp, challengeId), []);
  const resetPassword = useCallback(async (email: string, resetToken: string, newPassword: string) => api.resetPassword(email, resetToken, newPassword), []);
  const resendResetOtp = useCallback(async (email: string) => api.resendResetOtp(email), []);

  const updateProfile = useCallback(async (i: ProfileUpdateInput) => {
    const u = await api.updateProfile(i);
    // PATCH /users/me returns the normalized user: apply it directly instead
    // of an extra GET /users/me round-trip. api.updateProfile already merged
    // and cached it; here we only sync the auth state. `pro` is preserved if
    // a partial response ever omits providerProfile.
    setUser((prev) => (prev ? { ...prev, ...u, pro: u.pro ?? prev.pro } : u));
    return u;
  }, []);

  // ── Data Actions ──────────────────────────────────────────────────────
  const submitPro = useCallback(async (i: ProProfileInput) => {
    await api.submitProProfile(need().id, i);
    await refreshAll();
  }, [need, refreshAll]);

  // Background refresh after a mutation: the action itself already succeeded,
  // so the button must not keep spinning while every list reloads.
  const refreshInBackground = useCallback(() => {
    refreshData().catch(() => undefined);
  }, [refreshData]);

  const upsertRequest = useCallback((r: TransitRequest) => {
    setRequests((prev) => [r, ...prev.filter((x) => x.id !== r.id)]);
  }, []);

  const createRequest = useCallback(async (i: RequestInput) => {
    const r = await api.createRequest(need().id, i);
    upsertRequest(r); // visible immediately (detail screen finds it)
    refreshInBackground();
    return r;
  }, [need, refreshInBackground, upsertRequest]);

  const chooseOffer = useCallback(async (offerId: string) => {
    const r = await api.chooseOffer(need().id, offerId);
    upsertRequest(r);
    refreshInBackground();
  }, [need, refreshInBackground, upsertRequest]);

  const createFeePayment = useCallback(async (requestId: string) => {
    return api.createFeePayment(need().id, requestId);
  }, [need]);

  const confirmFeePayment = useCallback(async (paymentId: string) => {
    const r = await api.confirmFeePayment(paymentId);
    upsertRequest(r);
    refreshInBackground();
  }, [refreshInBackground, upsertRequest]);

  const createOffer = useCallback(async (requestId: string, i: OfferInput) => {
    await api.createOffer(need().id, requestId, i);
    refreshInBackground();
  }, [need, refreshInBackground]);

  const updateStep = useCallback(async (requestId: string, stepId: number, i: StepInput) => {
    const r = await api.updateStep(need().id, requestId, stepId, i);
    upsertRequest(r);
    refreshInBackground();
  }, [need, refreshInBackground, upsertRequest]);

  const markNotificationsRead = useCallback(async () => {
    // Optimistic: the badge clears at once; the server catches up behind.
    setNotifications((prev) => prev.map((n) => (n.read ? n : { ...n, read: true })));
    api.markNotificationsRead(need().id).then(refreshInBackground).catch(() => undefined);
  }, [need, refreshInBackground]);

  const devApprove = useCallback(async (status: 'approved' | 'incomplete' | 'rejected' | 'suspended') => {
    await api.devSetVerification(need().id, status);
    await refreshAll();
  }, [need, refreshAll]);

  const devGenerateOffers = useCallback(async (requestId: string) => {
    await api.devGenerateOffers(requestId);
    await refreshData();
  }, [refreshData]);

  const devReset = useCallback(async () => {
    await api.devReset();
    await refreshAll();
  }, [refreshAll]);

  // ── Context Values ────────────────────────────────────────────────────
  
  const authValue = useMemo<AuthState>(() => ({
    user, ready, login, loginWithGoogle, requestRegisterCode, register, logout, forgotPassword, verifyResetOtp, resetPassword, resendResetOtp,
    refreshAuth, updateProfile,
  }), [user, ready, login, loginWithGoogle, requestRegisterCode, register, logout, forgotPassword, verifyResetOtp, resetPassword, resendResetOtp,
    refreshAuth, updateProfile]);

  const dataValue = useMemo<DataState>(() => ({
    requests, offers, available, notifications,
    unread: notifications.filter((n) => !n.read).length,
    settings,
    dataLoading,
    dataError,
    refreshData,
  }), [requests, offers, available, notifications, settings, dataLoading, dataError, refreshData]);

  const actionsValue = useMemo<ActionsState>(() => ({
    submitPro, createRequest, chooseOffer, createFeePayment, confirmFeePayment,
    createOffer, updateStep, markNotificationsRead, devApprove, devGenerateOffers, devReset,
  }), [submitPro, createRequest, chooseOffer, createFeePayment, confirmFeePayment, createOffer, updateStep, markNotificationsRead, devApprove, devGenerateOffers, devReset]);

  return (
    <AuthCtx.Provider value={authValue}>
      <DataCtx.Provider value={dataValue}>
        <ActionsCtx.Provider value={actionsValue}>
          {children}
        </ActionsCtx.Provider>
      </DataCtx.Provider>
    </AuthCtx.Provider>
  );
}
