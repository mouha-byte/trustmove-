import React from 'react';
import { View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ShieldCheck, Clock, Wallet } from 'lucide-react-native';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Button, Card } from '../../components/ui';
import { Logo } from '../../components/Logo';
import { Txt } from '../../components/Txt';
import { Prefs } from '../../components/Prefs';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { FEATURES } from '../../config/features';
import { WhatsAppFab } from '../../components/domain';

export function WelcomeScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Welcome'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const items = [
    { Icon: ShieldCheck, text: t('home.trustVerified') },
    { Icon: Clock, text: t('home.trustValid') },
    { Icon: Wallet, text: t('home.trustSecure') },
  ];
  return (
    <Screen floatingAction={<WhatsAppFab />}>
      <View style={{ alignItems: 'center', marginTop: 40, marginBottom: 24, gap: 18 }}>
        <Logo size={200} />
        <Txt size={13} color={colors.textSec} align="center">{t('app.tagline')}</Txt>
      </View>
      <Txt w="extra" size={24} align="center">{t('welcome.title')}</Txt>
      <Txt size={14} color={colors.textSec} align="center" style={{ marginTop: 8, marginBottom: 22 }}>
        {t('welcome.subtitle')}
      </Txt>
      <Card style={{ gap: 12, marginBottom: 22 }}>
        {items.map(({ Icon, text }) => (
          <View key={text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 38, height: 38, borderRadius: 13, backgroundColor: colors.blueSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon size={19} color={colors.blue} />
            </View>
            <Txt w="semibold" size={14}>{text}</Txt>
          </View>
        ))}
      </Card>
      <View style={{ gap: 12 }}>
        <Button label={t('welcome.create')} onPress={() => navigation.navigate('Register')} />
        <Button label={t('welcome.login')} variant="secondary" onPress={() => navigation.navigate('Login')} />
      </View>
      <View style={{ marginTop: 28 }}>
        <Prefs />
      </View>
      {FEATURES.devTools && null}
    </Screen>
  );
}
