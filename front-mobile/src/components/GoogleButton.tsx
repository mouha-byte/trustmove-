import React, { useState } from 'react';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { Button } from './ui';
import { Txt } from './Txt';
import { useLang } from '../hooks/useLang';
import { useTheme } from '../theme/ThemeProvider';
import { useApp } from '../store/AppContext';
import { useToast } from '../store/Toast';
import { ApiError } from '../api';

/** Web client of the Google project: the server checks the token was issued for it. Not a secret. */
GoogleSignin.configure({ webClientId: '266033585629-tvpa5s649hppb0gttpcrck71eek72i9j.apps.googleusercontent.com' });

export function GoogleButton() {
  const { t } = useLang();
  const { colors } = useTheme();
  const { loginWithGoogle } = useApp();
  const toast = useToast();
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [loading, setLoading] = useState(false);

  const press = async () => {
    setLoading(true);
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      // Forget the previous choice so the account list is always offered.
      await GoogleSignin.signOut().catch(() => null);
      const res = await GoogleSignin.signIn();
      if (res.type !== 'success' || !res.data.idToken) return;
      const idToken = res.data.idToken;
      const profile = await loginWithGoogle({ idToken });
      if (profile) nav.navigate('GoogleProfile', { idToken, email: profile.email, firstName: profile.firstName, lastName: profile.lastName });
    } catch (x) {
      toast.show(t(x instanceof ApiError ? `errors.${x.code}` : 'auth.googleError'), undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Txt size={12} color={colors.textMuted} align="center">{t('auth.or')}</Txt>
      <Button variant="ghost" label={t('auth.google')} onPress={() => void press()} loading={loading} />
    </>
  );
}
