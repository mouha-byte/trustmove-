import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CheckCircle2, Trash2 } from 'lucide-react-native';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Card } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { OtpInput } from '../../components/OtpInput';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError, apiClient } from '../../api';
import {
  DEFAULT_RESEND_SECONDS, formatCountdown, isCompleteOtp, maskEmail,
} from '../../utils/emailVerification';
import {
  mapRequestError, mapVerifyError, parseCooldownSeconds,
  type DeletionErrorKind,
} from '../../utils/accountDeletion';

type Props = NativeStackScreenProps<RootStackParamList, 'AccountDeletionVerify'>;
type Phase = 'otp' | 'verifying' | 'confirm' | 'deleting' | 'deleted';

const ERROR_KEY: Record<DeletionErrorKind, string> = {
  network: 'deleteAccount.errNetwork',
  unauthorized: 'deleteAccount.errUnauthorized',
  rate_limited: 'deleteAccount.errRateLimited',
  invalid_otp: 'deleteAccount.errInvalid',
  expired_otp: 'deleteAccount.errExpired',
  too_many_attempts: 'deleteAccount.errTooMany',
  generic: 'deleteAccount.errGeneric',
};

const AUTO_LOGOUT_MS = 1600;

/**
 * Complete account-deletion flow (real backend contract):
 *   request-otp (done by the entry screen) → verify-otp → deletionToken
 *   → user confirms → POST /auth/account-deletion/confirm → sessions revoked
 *   → local logout → Login.
 *
 * The deletionToken lives only in a ref (memory), is single-use and
 * short-lived server-side. A 409 on confirm means the account was already
 * deleted (e.g. another device finished the flow) — we treat it as success
 * and log out rather than showing stale authenticated UI.
 */
export function AccountDeletionVerifyScreen({ navigation, route }: Props) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { user, logout } = useApp();
  const toast = useToast();

  const email = route.params?.email ?? user?.email ?? '';
  const [challengeId, setChallengeId] = useState(route.params?.challengeId ?? '');
  const [phase, setPhase] = useState<Phase>('otp');
  const [otp, setOtp] = useState('');
  const [error, setError] = useState<DeletionErrorKind | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(Date.now() + DEFAULT_RESEND_SECONDS * 1000);
  const [, forceTick] = useState(0);
  const inFlight = useRef(false);
  const deletionTokenRef = useRef<string | null>(null);
  const loggedOutRef = useRef(false);

  // 1s ticker for the resend countdown.
  useEffect(() => {
    if (cooldownUntil == null) return;
    const id = setInterval(() => {
      if (Date.now() >= cooldownUntil) setCooldownUntil(null);
      else forceTick((n) => n + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [cooldownUntil]);

  // Auto-logout shortly after the backend confirms deletion (or detects the
  // account already deleted). The screen unmounts when user becomes null.
  useEffect(() => {
    if (phase !== 'deleted' || loggedOutRef.current) return;
    loggedOutRef.current = true;
    const id = setTimeout(() => void logout(), AUTO_LOGOUT_MS);
    return () => clearTimeout(id);
  }, [phase, logout]);

  const cooldownLeft = cooldownUntil ? Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000)) : 0;

  const resend = useCallback(async () => {
    if (inFlight.current || cooldownLeft > 0) return;
    inFlight.current = true;
    setError(null);
    try {
      const res = await apiClient.requestAccountDeletionOtp();
      setChallengeId(res.challengeId);
      setOtp('');
      setCooldownUntil(Date.now() + DEFAULT_RESEND_SECONDS * 1000);
      toast.show(t('deleteAccount.codeSent'), undefined, 'ok');
    } catch (e) {
      const kind = mapRequestError(e);
      const parsed = e instanceof ApiError ? parseCooldownSeconds(e.message) : null;
      setCooldownUntil(Date.now() + (parsed ?? DEFAULT_RESEND_SECONDS) * 1000);
      toast.show(t(ERROR_KEY[kind]), undefined, 'error');
    } finally {
      inFlight.current = false;
    }
  }, [cooldownLeft, t, toast]);

  const verify = useCallback(async (code: string) => {
    if (inFlight.current || !isCompleteOtp(code) || !challengeId) return;
    inFlight.current = true;
    setPhase('verifying');
    setError(null);
    try {
      const res = await apiClient.verifyAccountDeletionOtp(challengeId, code);
      deletionTokenRef.current = res.deletionToken;
      setPhase('confirm');
    } catch (e) {
      const kind = mapVerifyError(e);
      setError(kind);
      setOtp('');
      setPhase('otp');
    } finally {
      inFlight.current = false;
    }
  }, [challengeId]);

  const confirmDelete = useCallback(async () => {
    const token = deletionTokenRef.current;
    if (inFlight.current || !token) return;
    inFlight.current = true;
    setPhase('deleting');
    setError(null);
    try {
      await apiClient.confirmAccountDeletion(token);
      deletionTokenRef.current = null;
      setPhase('deleted');
    } catch (e) {
      // 409 = already deleted elsewhere → same terminal state as success.
      if (e instanceof ApiError && e.status === 409) {
        deletionTokenRef.current = null;
        setPhase('deleted');
        return;
      }
      deletionTokenRef.current = null;
      const kind = mapVerifyError(e);
      setError(kind);
      setOtp('');
      setPhase('otp');
    } finally {
      inFlight.current = false;
    }
  }, []);

  const busy = phase === 'verifying' || phase === 'deleting';

  return (
    <Screen keyboard>
      <Header title={t('deleteAccount.otpTitle')} subtitle={t('deleteAccount.otpSub')} onBack={() => navigation.goBack()} />

      {phase === 'deleted' && (
        <Card style={{ alignItems: 'center', gap: 12, paddingVertical: 24 }}>
          <View style={{ width: 64, height: 64, borderRadius: 22, backgroundColor: colors.okSoft, alignItems: 'center', justifyContent: 'center' }}>
            <CheckCircle2 size={32} color={colors.ok} />
          </View>
          <Txt w="extra" size={17} align="center">{t('deleteAccount.deleted')}</Txt>
          <Txt size={13} color={colors.textSec} align="center">{t('deleteAccount.deletedBody')}</Txt>
          <View style={{ alignSelf: 'stretch', marginTop: 8 }}>
            <Button
              variant="secondary"
              label={t('common.continue')}
              onPress={() => void logout()}
            />
          </View>
        </Card>
      )}

      {phase === 'confirm' && (
        <Card style={{ alignItems: 'center', gap: 12, paddingVertical: 24 }}>
          <View style={{ width: 64, height: 64, borderRadius: 22, backgroundColor: colors.dangerSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Trash2 size={32} color={colors.danger} />
          </View>
          <Txt w="extra" size={17} align="center">{t('deleteAccount.finalTitle')}</Txt>
          <Txt size={13} color={colors.textSec} align="center">{t('deleteAccount.finalBody')}</Txt>
          <View style={{ alignSelf: 'stretch', gap: 10, marginTop: 8 }}>
            <Button
              variant="danger"
              label={t('deleteAccount.deleteBtn')}
              onPress={() => void confirmDelete()}
              accessibilityLabel={t('deleteAccount.deleteBtn')}
            />
            <Button variant="ghost" label={t('common.cancel')} onPress={() => navigation.goBack()} />
          </View>
        </Card>
      )}

      {phase === 'deleting' && (
        <Card style={{ alignItems: 'center', gap: 12, paddingVertical: 32 }}>
          <Txt w="extra" size={16} align="center">{t('deleteAccount.deleting')}</Txt>
          <Txt size={13} color={colors.textSec} align="center">{t('deleteAccount.deletingBody')}</Txt>
        </Card>
      )}

      {(phase === 'otp' || phase === 'verifying') && (
        <View style={{ gap: 16 }}>
          <Card style={{ alignItems: 'center', gap: 8 }}>
            <Txt size={13} color={colors.textSec}>{t('deleteAccount.sentTo')}</Txt>
            <Txt w="bold" size={15} align="center">{maskEmail(email)}</Txt>
          </Card>
          <OtpInput
            value={otp}
            onChange={(v) => { setOtp(v); if (error) setError(null); }}
            onComplete={(v) => void verify(v)}
            disabled={busy}
            error={!!error}
            autoFocus
            accessibilityLabel={t('deleteAccount.otpA11y')}
          />
          {!!error && <Txt size={12.5} color={colors.danger} align="center">{t(ERROR_KEY[error])}</Txt>}
          <Button
            label={phase === 'verifying' ? t('deleteAccount.verifying') : t('deleteAccount.verifyBtn')}
            onPress={() => void verify(otp)}
            loading={phase === 'verifying'}
            disabled={!isCompleteOtp(otp)}
            accessibilityLabel={t('deleteAccount.verifyBtn')}
          />
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Txt size={12.5} color={colors.textSec}>{t('deleteAccount.didntReceive')}</Txt>
            {cooldownLeft > 0 ? (
              <Txt size={13} w="semibold" color={colors.textMuted}>
                {t('deleteAccount.resendIn', { time: formatCountdown(cooldownLeft) })}
              </Txt>
            ) : (
              <Pressable onPress={() => void resend()} disabled={busy} hitSlop={8} style={{ padding: 6 }}>
                <Txt size={13} w="bold" color={colors.blue}>{t('deleteAccount.resend')}</Txt>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </Screen>
  );
}
