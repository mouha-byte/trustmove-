import React, { useRef, useState } from 'react';
import { GoogleButton } from '../../components/GoogleButton';
import { Pressable, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Briefcase, User } from 'lucide-react-native';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Input, Card } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { isEmail } from '../../utils/validate';
import { DIAL_CODES, normalizePhone } from '../../utils/phone';
import { Select } from '../../components/Select';
import type { Role } from '../../types';
import { Logo } from '../../components/Logo';

type TextInputInstance = React.ComponentRef<typeof TextInput>;
type Field = 'firstName' | 'lastName' | 'phone' | 'email' | 'pw';

// Email addresses and phone numbers always render LTR, even in Arabic.
const ltrField = { textAlign: 'left' as const, writingDirection: 'ltr' as const };

export function RegisterScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Register'>) {
  const { t, lang } = useLang();
  const { colors } = useTheme();
  const { register, requestRegisterCode } = useApp();
  const toast = useToast();
  const [role, setRole] = useState<Role>('client');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('216');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [loading, setLoading] = useState(false);
  // Étape 2 : le code reçu par e-mail, avant de créer le compte.
  const [codeStep, setCodeStep] = useState(false);
  const [otp, setOtp] = useState('');
  const [otpErr, setOtpErr] = useState<string>();
  const [err, setErr] = useState<Partial<Record<Field, string>>>({});
  const firstRef = useRef<TextInputInstance>(null);
  const lastRef = useRef<TextInputInstance>(null);
  const phoneRef = useRef<TextInputInstance>(null);
  const emailRef = useRef<TextInputInstance>(null);
  const pwRef = useRef<TextInputInstance>(null);
  const fieldRefs: Record<Field, React.RefObject<TextInputInstance | null>> = {
    firstName: firstRef, lastName: lastRef, phone: phoneRef, email: emailRef, pw: pwRef,
  };

  const fullPhone = normalizePhone(code, phone) ?? phone;
  const showError = (x: unknown) =>
    toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');

  const sendCode = async () => {
    setLoading(true);
    try {
      await requestRegisterCode({ email: email.trim(), phone: fullPhone, preferredLanguage: lang });
      setOtp('');
      setOtpErr(undefined);
      setCodeStep(true);
      toast.show(t('auth.codeSent'), undefined, 'ok');
    } catch (x) {
      showError(x);
    } finally {
      setLoading(false);
    }
  };

  const submit = async () => {
    if (loading) return;
    const e: Partial<Record<Field, string>> = {};
    if (!firstName.trim()) e.firstName = t('errors.required');
    if (!lastName.trim()) e.lastName = t('errors.required');
    if (!normalizePhone(code, phone)) e.phone = t('errors.invalidPhone');
    if (!isEmail(email)) e.email = t('errors.invalidEmail');
    if (pw.length < 8) e.pw = t('errors.shortPassword');
    else if (!/[A-Za-z]/.test(pw)) e.pw = t('errors.passwordLetter');
    else if (!/[0-9]/.test(pw)) e.pw = t('errors.passwordDigit');
    setErr(e);
    const firstInvalid = (['firstName', 'lastName', 'phone', 'email', 'pw'] as Field[]).find((f) => e[f]);
    if (firstInvalid) {
      fieldRefs[firstInvalid].current?.focus();
      return;
    }
    await sendCode();
  };

  const confirm = async () => {
    if (loading) return;
    if (!/^\d{6}$/.test(otp)) { setOtpErr(t('errors.invalidOtp')); return; }
    setLoading(true);
    try {
      await register({
        role,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: fullPhone,
        email: email.trim(),
        password: pw,
        preferredLanguage: lang,
        emailCode: otp,
      });
    } catch (x) {
      // 401 / 403 ici : code faux, expiré, ou trop d'essais.
      if (x instanceof ApiError && (x.status === 401 || x.status === 403)) setOtpErr(t('errors.wrongCode'));
      else showError(x);
    } finally {
      setLoading(false);
    }
  };

  const clearError = (f: Field) => setErr((prev) => (prev[f] ? { ...prev, [f]: undefined } : prev));

  const roles: { id: Role; title: string; sub: string; Icon: typeof User }[] = [
    { id: 'client', title: t('auth.roleClient'), sub: t('auth.roleClientSub'), Icon: User },
    { id: 'transitaire', title: t('auth.roleTransitaire'), sub: t('auth.roleTransitaireSub'), Icon: Briefcase },
  ];

  if (codeStep) {
    return (
      <Screen>
        <View style={{ alignItems: 'center', marginBottom: 18 }}><Logo size={72} /></View>
        <Header title={t('auth.registerTitle')} subtitle={t('auth.otpSub')} onBack={() => setCodeStep(false)} />
        <View style={{ gap: 14 }}>
          <Txt size={13} color={colors.textSec} align="center">{t('auth.otpSentTo')} {email.trim()}</Txt>
          <Input
            label={t('auth.otpLabel')} value={otp}
            onChangeText={(v) => { setOtp(v); setOtpErr(undefined); }}
            keyboardType="number-pad" maxLength={6} autoComplete="one-time-code"
            style={ltrField} accessibilityLabel={t('auth.otpLabel')} error={otpErr}
          />
          <Button label={t('auth.createBtn')} onPress={() => void confirm()} loading={loading} disabled={loading} />
          <Pressable onPress={() => void sendCode()} disabled={loading} style={{ alignItems: 'center', padding: 8 }}>
            <Txt size={13} color={colors.blue}>{t('auth.resendCode')}</Txt>
          </Pressable>
          <Pressable onPress={() => setCodeStep(false)} style={{ alignItems: 'center', padding: 8 }}>
            <Txt size={13} color={colors.textSec}>{t('auth.backToEmail')}</Txt>
          </Pressable>
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={{ alignItems: 'center', marginBottom: 18 }}><Logo size={72} /></View>
      <Header title={t('auth.registerTitle')} subtitle={t('auth.registerSub')} onBack={() => navigation.goBack()} />
      <View style={{ flexDirection: 'row', gap: 12, marginBottom: 18 }}>
        {roles.map(({ id, title, sub, Icon }) => {
          const active = role === id;
          return (
            <Pressable key={id} onPress={() => setRole(id)} style={{ flex: 1 }}>
              <Card accent={active ? colors.blue : undefined} style={{ alignItems: 'center', gap: 6, backgroundColor: active ? colors.blueSoft : colors.surface }}>
                <Icon size={26} color={active ? colors.blue : colors.textMuted} />
                <Txt w="bold" size={14} align="center">{title}</Txt>
                <Txt size={11.5} color={colors.textSec} align="center">{sub}</Txt>
              </Card>
            </Pressable>
          );
        })}
      </View>
      <View style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Input
              ref={firstRef}
              label={t('auth.firstName')} value={firstName}
              onChangeText={(v) => { setFirstName(v); clearError('firstName'); }}
              placeholder={t('auth.firstNamePlaceholder')} autoComplete="given-name"
              accessibilityLabel={t('auth.firstName')}
              returnKeyType="next" onSubmitEditing={() => lastRef.current?.focus()}
              error={err.firstName}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Input
              ref={lastRef}
              label={t('auth.lastName')} value={lastName}
              onChangeText={(v) => { setLastName(v); clearError('lastName'); }}
              placeholder={t('auth.lastNamePlaceholder')} autoComplete="family-name"
              accessibilityLabel={t('auth.lastName')}
              returnKeyType="next" onSubmitEditing={() => phoneRef.current?.focus()}
              error={err.lastName}
            />
          </View>
        </View>
        <Select label={t('auth.dialCode')} value={code} onChange={setCode} options={DIAL_CODES} />
        <Input
          ref={phoneRef}
          label={t('auth.phone')} value={phone}
          onChangeText={(v) => { setPhone(v); clearError('phone'); }}
          placeholder={code === '216' ? t('auth.phonePlaceholder') : ''} keyboardType="phone-pad"
          hint={code === '216' ? t('auth.phoneHint') : undefined} style={ltrField}
          accessibilityLabel={t('auth.phone')}
          returnKeyType="next" onSubmitEditing={() => emailRef.current?.focus()}
          error={err.phone}
        />
        <Input
          ref={emailRef}
          label={t('auth.email')} value={email}
          onChangeText={(v) => { setEmail(v); clearError('email'); }}
          placeholder={t('auth.emailPlaceholder')} autoCapitalize="none"
          autoComplete="email" keyboardType="email-address" style={ltrField}
          accessibilityLabel={t('auth.email')}
          returnKeyType="next" onSubmitEditing={() => pwRef.current?.focus()}
          error={err.email}
        />
        <Input
          ref={pwRef}
          label={t('auth.password')} value={pw}
          onChangeText={(v) => { setPw(v); clearError('pw'); }}
          placeholder={t('auth.passwordPlaceholder')} autoComplete="new-password"
          secureToggle hint={t('auth.passwordHint')} error={err.pw}
          accessibilityLabel={t('auth.password')}
        />
        <Button
          label={role === 'transitaire' ? t('auth.continueBtn') : t('auth.createBtn')}
          onPress={() => void submit()} loading={loading} disabled={loading}
          accessibilityLabel={t('auth.createBtn')}
        />
        <GoogleButton />
        <Pressable onPress={() => navigation.replace('Login')} style={{ alignItems: 'center', padding: 8 }}>
          <Txt size={13} color={colors.textSec}>
            {t('auth.haveAccount')} <Txt w="bold" size={13} color={colors.blue}>{t('welcome.login')}</Txt>
          </Txt>
        </Pressable>
      </View>
    </Screen>
  );
}
