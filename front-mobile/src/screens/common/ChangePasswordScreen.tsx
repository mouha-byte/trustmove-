import React, { useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Input, Card } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { OtpInput } from '../../components/OtpInput';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { maskEmail } from '../../utils/email';
import { isCompleteOtp } from '../../utils/emailVerification';

/**
 * Authenticated "Change Password" flow. The backend exposes no dedicated
 * change-password endpoint — the supported secure workflow is the public
 * password-recovery chain (forgot-password → verify-reset-otp →
 * reset-password), OTP-bound to the account's registered email. This screen
 * therefore never asks for an email address: it always uses the authenticated
 * user's email, shows it masked, and relies on the backend's challengeId /
 * resetToken authorization. A successful reset revokes ALL sessions
 * server-side, so the app logs out locally afterwards.
 */
export function ChangePasswordScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'ChangePassword'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { user, forgotPassword, verifyResetOtp, resetPassword, resendResetOtp, logout } = useApp();
  const toast = useToast();

  const email = user?.email ?? '';
  const masked = maskEmail(email);

  const [step, setStep] = useState<'intro' | 'otp' | 'reset'>('intro');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<{ otp?: string; password?: string; confirmPassword?: string }>({});
  const resendCooldownRef = useRef<number | null>(null);
  const resendLoadingRef = useRef(false);
  const inFlight = useRef(false);

  const goBackToIntro = () => {
    setStep('intro');
    setErr({});
    setOtp('');
    setChallengeId('');
    setResetToken('');
  };

  const handleSendCode = async () => {
    if (loading || !email) return;
    setLoading(true);
    try {
      const res = await forgotPassword(email);
      // Empty challengeId means the backend returned its generic
      // anti-enumeration response — for the user's own email this should not
      // happen, but treat it as a recoverable failure rather than a dead end.
      if (!res.challengeId) {
        toast.show(t('errors.generic'), undefined, 'error');
        return;
      }
      setChallengeId(res.challengeId);
      setStep('otp');
      toast.show(t('auth.codeSent'), undefined, 'ok');
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (code: string) => {
    if (inFlight.current || loading) return;
    const clean = code.trim();
    if (!isCompleteOtp(clean)) {
      setErr({ otp: t('errors.invalidOtp') });
      return;
    }
    if (!challengeId) {
      setErr({ otp: t('errors.invalidOtp') });
      return;
    }
    inFlight.current = true;
    setLoading(true);
    try {
      const res = await verifyResetOtp(email, clean, challengeId);
      if (!res.resetToken) {
        setErr({ otp: t('errors.invalidOtp') });
        return;
      }
      setResetToken(res.resetToken);
      setStep('reset');
      setErr({});
      toast.show(t('auth.otpVerified'), undefined, 'ok');
    } catch (x) {
      const e = x instanceof ApiError ? x.code : 'generic';
      setErr({ otp: t(`errors.${e}`) });
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendLoadingRef.current || loading) return;
    if (resendCooldownRef.current) {
      const remaining = Math.ceil((resendCooldownRef.current - Date.now()) / 1000);
      if (remaining > 0) {
        toast.show(`${t('auth.waitBeforeResend')} ${remaining}s`, undefined, 'info');
        return;
      }
    }
    resendLoadingRef.current = true;
    setLoading(true);
    try {
      const res = await resendResetOtp(email);
      if (res.challengeId) {
        setChallengeId(res.challengeId);
        setOtp('');
      }
      resendCooldownRef.current = Date.now() + 60 * 1000;
      toast.show(t('auth.codeResent'), undefined, 'ok');
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
      resendLoadingRef.current = false;
    }
  };

  const validateNewPassword = (pw: string): string | undefined => {
    // Mirrors the backend policy (auth.service validatePassword):
    // min 8 chars + at least one letter + at least one digit.
    if (pw.length < 8) return t('errors.shortPassword');
    if (!/[A-Za-z]/.test(pw)) return t('errors.passwordLetter');
    if (!/[0-9]/.test(pw)) return t('errors.passwordDigit');
    return undefined;
  };

  const handleResetPassword = async () => {
    if (loading || inFlight.current) return;
    const e: { password?: string; confirmPassword?: string } = {};
    const pwErr = validateNewPassword(newPassword);
    if (pwErr) e.password = pwErr;
    if (newPassword !== confirmPassword) e.confirmPassword = t('errors.passwordMismatch');
    setErr(e);
    if (e.password || e.confirmPassword) return;

    inFlight.current = true;
    setLoading(true);
    try {
      await resetPassword(email, resetToken, newPassword);
      // The backend revoked every session for this account — clear local
      // tokens/state (best-effort) and let the navigator swap to the guest
      // stack. Never claim success before this backend call resolves.
      toast.show(t('auth.passwordReset'), undefined, 'ok');
      setNewPassword('');
      setConfirmPassword('');
      setOtp('');
      setResetToken('');
      await logout();
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  const renderStep = () => {
    switch (step) {
      case 'intro':
        return (
          <View style={{ gap: 14 }}>
            <Card style={{ gap: 8 }}>
              <Txt size={13} color={colors.textSec}>{t('auth.cpRegisteredEmail')}</Txt>
              <Txt w="semibold" size={15} style={{ writingDirection: 'ltr', textAlign: 'left' }}>{masked}</Txt>
            </Card>
            <Txt size={13} color={colors.textSec}>{t('auth.cpSub')}</Txt>
            <Button label={t('auth.cpSendCode')} onPress={handleSendCode} loading={loading} disabled={!email} />
          </View>
        );
      case 'otp':
        return (
          <View style={{ gap: 14 }}>
            <Txt size={13} color={colors.textSec} align="center">
              {t('auth.otpSentTo')} <Txt w="semibold">{masked}</Txt>
            </Txt>
            <OtpInput
              value={otp}
              onChange={(v) => { setOtp(v); if (err.otp) setErr({}); }}
              onComplete={(v) => void handleVerifyOtp(v)}
              disabled={loading}
              error={!!err.otp}
              autoFocus
              accessibilityLabel={t('auth.otpLabel')}
            />
            {!!err.otp && <Txt size={12} color={colors.danger}>{err.otp}</Txt>}
            <Button label={t('auth.verifyCode')} onPress={() => void handleVerifyOtp(otp)} loading={loading} disabled={otp.length !== 6} />
            <Pressable onPress={handleResendOtp} style={{ alignItems: 'center', padding: 8 }} disabled={loading}>
              <Txt size={13} color={colors.blue}>{t('auth.resendCode')}</Txt>
            </Pressable>
            <Pressable onPress={goBackToIntro} style={{ alignItems: 'center', padding: 8 }}>
              <Txt size={13} color={colors.textSec}>{t('auth.backToEmail')}</Txt>
            </Pressable>
          </View>
        );
      case 'reset':
        return (
          <View style={{ gap: 14 }}>
            <Txt size={13} color={colors.textSec}>{t('auth.cpPasswordHint')}</Txt>
            <Input
              label={t('auth.newPassword')} value={newPassword}
              onChangeText={(v) => { setNewPassword(v); if (err.password) setErr({ ...err, password: undefined }); }}
              secureTextEntry secureToggle hint={t('auth.cpPasswordHint')}
              autoComplete="new-password" error={err.password}
            />
            <Input
              label={t('auth.confirmPassword')} value={confirmPassword}
              onChangeText={(v) => { setConfirmPassword(v); if (err.confirmPassword) setErr({ ...err, confirmPassword: undefined }); }}
              secureTextEntry secureToggle autoComplete="new-password"
              error={err.confirmPassword}
            />
            <Button label={t('auth.resetBtn')} onPress={handleResetPassword} loading={loading} />
            <Txt size={12} color={colors.textMuted} align="center">{t('auth.cpSessionNotice')}</Txt>
          </View>
        );
    }
  };

  return (
    <Screen keyboard>
      <Header
        title={t('auth.changePasswordTitle')}
        subtitle={t(`auth.${step === 'reset' ? 'resetPasswordSub' : 'cpSubTitle'}`)}
        onBack={() => (step === 'intro' ? navigation.goBack() : goBackToIntro())}
      />
      {renderStep()}
    </Screen>
  );
}
