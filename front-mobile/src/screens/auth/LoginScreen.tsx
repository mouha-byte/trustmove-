import React, { useEffect, useState } from 'react';
import { GoogleButton } from '../../components/GoogleButton';
import * as SecureStore from 'expo-secure-store';
import { Pressable, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Input, Card, Chip } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { FEATURES } from '../../config/features';
import { Logo } from '../../components/Logo';

export function LoginScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Login'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { login } = useApp();
  const toast = useToast();
  const [id, setId] = useState('');
  const [pw, setPw] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<{ id?: string; pw?: string }>({});

  const [remember, setRemember] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync('login').then((v) => {
      if (!v) return;
      const saved = JSON.parse(v) as { id: string; pw: string };
      setId(saved.id); setPw(saved.pw); setRemember(true);
    }).catch(() => undefined);
  }, []);

  const submit = async (i = id, p = pw) => {
    const e: typeof err = {};
    if (!i.trim()) e.id = t('errors.required');
    if (!p) e.pw = t('errors.required');
    setErr(e);
    if (e.id || e.pw) return;
    setLoading(true);
    try {
      await login(i, p);
      // Saved only after a successful sign-in; unticking erases it.
      await (remember
        ? SecureStore.setItemAsync('login', JSON.stringify({ id: i, pw: p }))
        : SecureStore.deleteItemAsync('login')).catch(() => undefined);
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  const demo = [
    { label: t('auth.demoClient'), id: 'client@demo.tn' },
    { label: `${t('auth.demoPro')} 1`, id: 'pro1@demo.tn' },
    { label: `${t('auth.demoPro')} 2`, id: 'pro2@demo.tn' },
  ];

  return (
    <Screen>
      <View style={{ alignItems: 'center', marginBottom: 18 }}><Logo size={72} /></View>
      <Header title={t('auth.loginTitle')} subtitle={t('auth.loginSub')} onBack={() => navigation.goBack()} />
      <View style={{ gap: 14 }}>
        <Input
          label={t('auth.identifier')} value={id} onChangeText={setId} autoCapitalize="none"
          keyboardType="email-address" error={err.id}
        />
        <Input label={t('auth.password')} value={pw} onChangeText={setPw} secureTextEntry error={err.pw} />
        <Chip label={`${remember ? '✓ ' : ''}${t('auth.remember')}`} active={remember} onPress={() => setRemember((v) => !v)} />
        <Button label={t('auth.loginBtn')} onPress={() => submit()} loading={loading} />
        <GoogleButton />
        <Pressable onPress={() => navigation.navigate('ForgotPassword')} style={{ alignItems: 'center', padding: 8 }}>
          <Txt size={13} color={colors.textSec}>
            {t('auth.forgotPassword')}
          </Txt>
        </Pressable>
        <Pressable onPress={() => navigation.replace('Register')} style={{ alignItems: 'center', padding: 8 }}>
          <Txt size={13} color={colors.textSec}>
            {t('auth.noAccount')} <Txt w="bold" size={13} color={colors.blue}>{t('welcome.create')}</Txt>
          </Txt>
        </Pressable>
      </View>
      {FEATURES.devTools && (
        <Card style={{ marginTop: 20, gap: 10 }}>
          <Txt w="extra" size={14}>{t('auth.demoTitle')}</Txt>
          <Txt size={12} color={colors.textSec}>{t('auth.demoText')}</Txt>
          {demo.map((d) => (
            <Button key={d.id} small variant="secondary" label={`${d.label} — ${d.id}`} onPress={() => submit(d.id, 'demo1234')} />
          ))}
        </Card>
      )}
    </Screen>
  );
}
