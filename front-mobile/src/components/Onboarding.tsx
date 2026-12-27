import React, { useEffect, useState } from 'react';
import { Modal, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Button } from './ui';
import { Txt } from './Txt';
import { useLang } from '../hooks/useLang';
import { useTheme } from '../theme/ThemeProvider';

const KEY = 'onboarding.done';

/** Guide de 3 écrans montré une seule fois au client, que l'on peut passer. */
export function Onboarding() {
  const { t, dir } = useLang();
  const { colors } = useTheme();
  const [step, setStep] = useState(0); // 0 = hidden

  useEffect(() => {
    AsyncStorage.getItem(KEY).then((v) => { if (!v) setStep(1); }).catch(() => undefined);
  }, []);

  const close = () => {
    setStep(0);
    AsyncStorage.setItem(KEY, '1').catch(() => undefined);
  };

  return (
    <Modal visible={step > 0} animationType="fade" onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 16, backgroundColor: colors.bg, direction: dir }}>
        <Txt w="extra" size={44} color={colors.blue} align="center">{step}/3</Txt>
        <Txt w="extra" size={22} align="center">{t(`onboarding.t${step || 1}`)}</Txt>
        <Txt size={15} align="center">{t(`onboarding.b${step || 1}`)}</Txt>
        <Button label={t(step < 3 ? 'onboarding.next' : 'onboarding.start')} onPress={() => (step < 3 ? setStep(step + 1) : close())} />
        <Button variant="ghost" label={t('onboarding.skip')} onPress={close} />
      </View>
    </Modal>
  );
}
