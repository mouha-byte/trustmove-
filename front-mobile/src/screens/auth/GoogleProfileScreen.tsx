import React, { useState } from 'react';
import { View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Button, Input, Segmented } from '../../components/ui';
import { Select } from '../../components/Select';
import { useLang } from '../../hooks/useLang';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { ApiError } from '../../api';
import { DIAL_CODES, normalizePhone } from '../../utils/phone';

/** What Google does not give: client or transitaire, and the phone number. */
export function GoogleProfileScreen({ navigation, route }: NativeStackScreenProps<RootStackParamList, 'GoogleProfile'>) {
  const { t, lang } = useLang();
  const { loginWithGoogle } = useApp();
  const toast = useToast();
  const { idToken, email } = route.params;
  const [role, setRole] = useState<'CLIENT' | 'TRANSITAIRE'>('CLIENT');
  const [firstName, setFirstName] = useState(route.params.firstName);
  const [lastName, setLastName] = useState(route.params.lastName);
  const [code, setCode] = useState('216');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<{ firstName?: string; lastName?: string; phone?: string }>({});

  const submit = async () => {
    const full = normalizePhone(code, phone);
    const e: typeof err = {};
    if (!firstName.trim()) e.firstName = t('errors.required');
    if (!lastName.trim()) e.lastName = t('errors.required');
    if (!full) e.phone = t('errors.invalidPhone');
    setErr(e);
    if (e.firstName || e.lastName || !full) return;
    setLoading(true);
    try {
      await loginWithGoogle({ idToken, role, phone: full, firstName: firstName.trim(), lastName: lastName.trim(), preferredLanguage: lang });
    } catch (x) {
      toast.show(t(`errors.${x instanceof ApiError ? x.code : 'generic'}`), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Header title={t('auth.completeTitle')} subtitle={email} onBack={() => navigation.goBack()} />
      <View style={{ gap: 14 }}>
        <Segmented<'CLIENT' | 'TRANSITAIRE'>
          value={role} onChange={setRole}
          options={[{ id: 'CLIENT', label: t('auth.roleClient') }, { id: 'TRANSITAIRE', label: t('auth.roleTransitaire') }]}
        />
        <Input label={t('auth.firstName')} value={firstName} onChangeText={setFirstName} error={err.firstName} />
        <Input label={t('auth.lastName')} value={lastName} onChangeText={setLastName} error={err.lastName} />
        <Select label={t('auth.dialCode')} value={code} onChange={setCode} options={DIAL_CODES} />
        <Input
          label={t('auth.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" error={err.phone}
          placeholder={code === '216' ? t('auth.phonePlaceholder') : ''} hint={code === '216' ? t('auth.phoneHint') : undefined}
        />
        <Button label={t('auth.createBtn')} onPress={() => void submit()} loading={loading} />
      </View>
    </Screen>
  );
}
