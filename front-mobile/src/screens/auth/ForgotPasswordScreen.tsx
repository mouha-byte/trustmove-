import React, { useState, useRef } from 'react';
import { Pressable, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Input } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { Logo } from '../../components/Logo';

export function ForgotPasswordScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'ForgotPassword'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { forgotPassword, verifyResetOtp, resetPassword, resendResetOtp } = useApp();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<{ email?: string; otp?: string; password?: string; confirmPassword?: string }>({});
  const [step, setStep] = useState<'email' | 'otp' | 'reset'>('email');
  const [challengeId, setChallengeId] = useState('');
  const [resetToken, setResetToken] = useState('');
  const resendCooldownRef = useRef<number | null>(null);
  const resendLoadingRef = useRef(false);

  const validateEmail = (e: string) => {
    const error: typeof err = {};
    if (!e.trim()) error.email = t('errors.required');
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) error.email = t('errors.invalidEmail');
    setErr(error);
    return !error.email;
  };

  const handleForgotPassword = async () => {
    if (!validateEmail(email)) return;
    setLoading(true);
    try {
      const res = await forgotPassword(email);
      setChallengeId(res.challengeId ?? '');
      setStep('otp');
      toast.show(t('auth.codeSent'), undefined, 'ok');
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    const error: typeof err = {};
    if (!otp.trim()) error.otp = t('errors.required');
    else if (otp.length !== 6) error.otp = t('errors.invalidOtp');
    // Guard against empty challengeId
    if (!challengeId) error.otp = t('errors.invalidOtp');
    setErr(error);
    if (error.otp) return;
    setLoading(true);
    try {
      const res = await verifyResetOtp(email, otp, challengeId);
      setResetToken(res.resetToken ?? '');
      setStep('reset');
      toast.show(t('auth.otpVerified'), undefined, 'ok');
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    const error: typeof err = {};
    if (newPassword.length < 8) error.password = t('errors.shortPassword');
    if (newPassword !== confirmPassword) error.confirmPassword = t('errors.passwordMismatch');
    setErr(error);
    if (error.password || error.confirmPassword) return;
    setLoading(true);
    try {
      await resetPassword(email, resetToken, newPassword);
      toast.show(t('auth.passwordReset'), undefined, 'ok');
      navigation.replace('Login');
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    // Debounce: prevent duplicate calls
    if (resendLoadingRef.current) return;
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
      setChallengeId(res.challengeId ?? '');
      // Update local cooldown tracker
      resendCooldownRef.current = Date.now() + 60 * 1000;
      toast.show(t('auth.codeResent'), undefined, 'ok');
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
      resendLoadingRef.current = false;
    }
  };

  const renderStep = () => {
    switch (step) {
      case 'email':
        return (
          <View style={{ gap: 14 }}>
            <Input label={t('auth.email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" error={err.email} />
            <Button label={t('auth.sendCode')} onPress={handleForgotPassword} loading={loading} />
            <Pressable onPress={() => navigation.replace('Login')} style={{ alignItems: 'center', padding: 8 }}>
              <Txt size={13} color={colors.textSec}>{t('auth.backToLogin')}</Txt>
            </Pressable>
          </View>
        );
      case 'otp':
        return (
          <View style={{ gap: 14 }}>
            <Txt size={13} color={colors.textSec} align="center">{t('auth.otpSentTo')} {email}</Txt>
            <Input label={t('auth.otpLabel')} value={otp} onChangeText={setOtp} keyboardType="number-pad" maxLength={6} error={err.otp} />
            <Button label={t('auth.verifyCode')} onPress={handleVerifyOtp} loading={loading} />
            <Pressable onPress={handleResendOtp} style={{ alignItems: 'center', padding: 8 }}>
              <Txt size={13} color={colors.blue}>{t('auth.resendCode')}</Txt>
            </Pressable>
            <Pressable onPress={() => { setStep('email'); setErr({}); setChallengeId(''); setResetToken(''); }} style={{ alignItems: 'center', padding: 8 }}>
              <Txt size={13} color={colors.textSec}>{t('auth.backToEmail')}</Txt>
            </Pressable>
          </View>
        );
      case 'reset':
        return (
          <View style={{ gap: 14 }}>
            <Input label={t('auth.newPassword')} value={newPassword} onChangeText={setNewPassword} secureTextEntry hint={t('auth.passwordHint')} error={err.password} />
            <Input label={t('auth.confirmPassword')} value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry error={err.confirmPassword} />
            <Button label={t('auth.resetBtn')} onPress={handleResetPassword} loading={loading} />
          </View>
        );
    }
  };

  return (
    <Screen>
      <View style={{ alignItems: 'center', marginBottom: 18 }}><Logo size={72} /></View>
      <Header title={t(`auth.${step === 'email' ? 'forgotPasswordTitle' : step === 'otp' ? 'forgotPasswordTitle' : 'resetPasswordTitle'}`)} subtitle={t(`auth.${step === 'email' ? 'forgotPasswordSub' : step === 'otp' ? 'otpSub' : 'resetPasswordSub'}`)} onBack={() => step === 'email' ? navigation.goBack() : (setStep('email'), setErr({}), setChallengeId(''), setResetToken(''))} />
      {renderStep()}
    </Screen>
  );
}