import React from 'react';
import { View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { LinearGradient } from 'expo-linear-gradient';
import { Check, Clock3, MessageCircle, ShieldCheck } from 'lucide-react-native';
import type { RootStackParamList } from '../../navigation/types';
import { Screen, Header, Card, Button } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { useToast } from '../../store/Toast';
import { formatWhatsAppMessage, openWhatsApp as launchWhatsApp } from '../../utils/whatsapp';
import type { Lang } from '../../types';

export function SupportScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Support'>) {
  const { t, lang } = useLang();
  const { colors } = useTheme();
  const { settings } = useApp();
  const toast = useToast();
  const isTabScreen = (navigation.getState() as { type?: string }).type === 'tab';

  const openConsultation = async () => {
    const number = (settings.whatsappNumber ?? '').trim();
    if (!number || !/^[0-9]{6,15}$/.test(number)) {
      toast.show(t('errors.generic'), undefined, 'error');
      return;
    }
    const message = formatWhatsAppMessage(lang, undefined, t('whatsapp.topicConsult'), {
      language: t('whatsapp.languageLabel'),
      reference: t('whatsapp.referenceLabel'),
      subject: t('whatsapp.subjectLabel'),
      languageNames: {
        fr: t('whatsapp.languageFr'),
        en: t('whatsapp.languageEn'),
        ar: t('whatsapp.languageAr'),
      } satisfies Record<Lang, string>,
    });
    const opened = await launchWhatsApp(number, message);
    if (!opened) toast.show(t('errors.generic'), undefined, 'error');
  };

  const steps = [
    t('support.howItWorksStep1'),
    t('support.howItWorksStep2'),
    t('support.howItWorksStep3'),
  ];

  return (
    <Screen tabBar={isTabScreen}>
      <Header title={t('support.title')} onBack={!isTabScreen ? () => navigation.goBack() : undefined} />

      <LinearGradient
        colors={['#012C4E', '#0B4A82']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.hero}
      >
        <View style={styles.heroIcon}>
          <MessageCircle size={30} color="#FFFFFF" />
        </View>
        <Txt w="extra" size={20} color="#FFFFFF" align="center">{t('support.title')}</Txt>
        <Txt size={13.5} color="#E5EDF7" align="center" style={{ lineHeight: 20 }}>
          {t('support.description')}
        </Txt>
        <Button
          variant="whatsapp"
          label={t('support.whatsapp')}
          icon={<MessageCircle size={19} color="#FFFFFF" />}
          onPress={openConsultation}
          style={{ width: '100%', marginTop: 4 }}
        />
      </LinearGradient>

      <Card style={{ marginTop: 18, padding: 18 }}>
        <Txt w="extra" size={16} color={colors.text} style={{ marginBottom: 8 }}>
          {t('support.howItWorks')}
        </Txt>
        <View style={{ gap: 14 }}>
          {steps.map((step, index) => {
            const Icon = index === 0 ? MessageCircle : index === 1 ? ShieldCheck : Clock3;
            return (
              <View key={step} style={styles.stepRow}>
                <View style={[styles.stepIcon, { backgroundColor: index === 2 ? colors.okSoft : colors.blueSoft }]}>
                  {index === 2 ? <Check size={17} color={colors.ok} /> : <Icon size={17} color={colors.blue} />}
                </View>
                <Txt size={15} color={colors.text} style={{ flex: 1, lineHeight: 22 }}>{step}</Txt>
              </View>
            );
          })}
        </View>
      </Card>

      <Card style={{ marginTop: 14, padding: 18, gap: 12 }}>
        <Txt w="extra" size={16}>{t('support.faqTitle')}</Txt>
        {[1, 2, 3].map((n) => (
          <View key={n} style={{ gap: 3 }}>
            <Txt w="bold" size={14}>{t(`support.q${n}`)}</Txt>
            <Txt size={13.5} style={{ lineHeight: 20 }}>{t(`support.a${n}`)}</Txt>
          </View>
        ))}
      </Card>
    </Screen>
  );
}

export default SupportScreen;

const styles = {
  hero: { alignItems: 'center' as const, gap: 12, padding: 22, borderRadius: 28, elevation: 7, shadowColor: '#012C4E', shadowOpacity: 0.22, shadowRadius: 15, shadowOffset: { width: 0, height: 8 } },
  heroIcon: { width: 64, height: 64, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.17)', alignItems: 'center' as const, justifyContent: 'center' as const, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
  stepRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 11 },
  stepIcon: { width: 34, height: 34, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const },
};
