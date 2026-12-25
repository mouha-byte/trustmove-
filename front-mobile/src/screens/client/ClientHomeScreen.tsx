import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, View } from 'react-native';
import type { BottomTabNavigationProp, BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ArrowRight,
  Bell,
  ChevronRight,
  FileCheck2,
  Globe2,
  MapPin,
  MessageCircle,
  Package,
} from 'lucide-react-native';
import type { TabParamList, RootStackParamList } from '../../navigation/types';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { Screen } from '../../components/ui';
import { Txt } from '../../components/Txt';
import { NotifBell } from '../../components/NotifBell';
import { useLang } from '../../hooks/useLang';
import { useTheme } from '../../theme/ThemeProvider';
import { useApp } from '../../store/AppContext';
import { Logo } from '../../components/Logo';

interface HowStep {
  n: number;
  h: string;
  s: string;
}

function rise(value: Animated.Value) {
  return {
    opacity: value,
    transform: [
      { translateY: value.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) },
      { scale: value.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
    ],
  };
}

export function ClientHomeScreen(_: BottomTabScreenProps<TabParamList, 'ClientHome'>) {
  const { t } = useLang();
  const { colors } = useTheme();
  const { user, notifications } = useApp();
  const tabNav = useNavigation<BottomTabNavigationProp<TabParamList>>();
  const rootNav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const entrance = useRef(Array.from({ length: 7 }, () => new Animated.Value(0))).current;
  const floatValues = useRef(Array.from({ length: 5 }, () => new Animated.Value(0))).current;
  const shineValue = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const enter = Animated.stagger(
      30,
      entrance.map((value) => Animated.timing(value, {
        toValue: 1,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      })),
    );
    enter.start();

    const floatLoops = floatValues.map((value, index) => Animated.loop(
      Animated.sequence([
        Animated.delay(index * 140),
        Animated.timing(value, {
          toValue: 1,
          duration: 1900 + index * 160,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(value, {
          toValue: 0,
          duration: 1900 + index * 160,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    ));
    floatLoops.forEach((animation) => animation.start());

    const shine = Animated.loop(Animated.sequence([
      Animated.delay(650),
      Animated.timing(shineValue, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.delay(1100),
      Animated.timing(shineValue, { toValue: 0, duration: 0, useNativeDriver: true }),
    ]));
    shine.start();

    return () => {
      enter.stop();
      floatLoops.forEach((animation) => animation.stop());
      shine.stop();
    };
  }, [entrance, floatValues, shineValue]);

  const how: HowStep[] = [
    { n: 1, h: t('home.how1'), s: t('home.how1t') },
    { n: 2, h: t('home.how2'), s: t('home.how2t') },
    { n: 3, h: t('home.how3'), s: t('home.how3t') },
  ];

  const services = [
    {
      key: 'transit', Icon: FileCheck2, title: t('home.serviceTransit'), desc: t('home.serviceTransitDesc'),
      gradient: ['#3F8FD2', '#012C4E'] as [string, string], onPress: () => rootNav.navigate('NewRequest'),
    },
    {
      key: 'tracking', Icon: MapPin, title: t('home.serviceTracking'), desc: t('home.serviceTrackingDesc'),
      gradient: ['#C9423A', '#8E1612'] as [string, string], onPress: () => tabNav.navigate('ClientRequests'),
    },
  ];

  const initials = user?.name
    ?.trim()
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'TM';

  const floatStyle = (index: number, distance = 8) => ({
    transform: [{ translateY: floatValues[index].interpolate({ inputRange: [0, 1], outputRange: [0, -distance] }) }],
  });

  return (
    <Screen tabBar>
      <Animated.View style={[styles.header, rise(entrance[0])]}>
        <View style={styles.brand}>
          <Animated.View style={floatStyle(0, 4)}>
            <Logo size={46} />
          </Animated.View>
          <View style={{ flex: 1 }}>
            {/* Le nom de la marque se lit de gauche à droite, même en arabe (sinon « MoveTrust »). */}
            <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', direction: 'ltr' }}>
              <Txt w="extra" size={19} color={colors.text}>Trust</Txt>
              <Txt w="extra" size={19} color={colors.carmine}>Move</Txt>
            </View>
            <Txt size={11} color={colors.textSec} numberOfLines={1}>{t('app.tagline')}</Txt>
          </View>
        </View>
        <View style={styles.headerActions}>
          <NotifBell />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('tabs.profile')}
            onPress={() => tabNav.navigate('ClientProfile')}
            style={[styles.avatar, { backgroundColor: colors.blue }]}
          >
            <Txt w="bold" size={12} color="#FFFFFF">{initials}</Txt>
          </Pressable>
        </View>
      </Animated.View>

      <Animated.View style={[styles.hero, rise(entrance[1])]}>
        <LinearGradient
          colors={['#012C4E', '#0B4A82', '#173E65']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroGradient}
        />
        <Animated.View style={[styles.heroOrb, styles.heroOrbOne, floatStyle(1, 10)]} />
        <Animated.View style={[styles.heroOrb, styles.heroOrbTwo, floatStyle(2, 7)]} />
        <Animated.View style={[styles.heroOrb, styles.heroOrbRed, floatStyle(3, 8)]} />

        <Animated.View style={[styles.floatingIcon, styles.floatOne, floatStyle(2, 9)]}>
          <Package size={22} color="#FFFFFF" />
        </Animated.View>
        <Animated.View style={[styles.floatingIcon, styles.floatTwo, floatStyle(3, 7)]}>
          <FileCheck2 size={20} color="#FFFFFF" />
        </Animated.View>
        <Animated.View style={[styles.floatingIcon, styles.floatThree, floatStyle(4, 6)]}>
          <Globe2 size={18} color="#FFFFFF" />
        </Animated.View>

        <View style={styles.heroCopy}>
          <Txt w="extra" size={23} color="#FFFFFF" style={{ lineHeight: 29 }}>
            {t('home.greeting')}
          </Txt>
          <Txt w="extra" size={23} color="#FFFFFF" style={{ lineHeight: 29, marginBottom: 8 }}>
            {t('home.heroTitle')}
          </Txt>
          <Txt size={13} color="#E5EDF7" style={{ lineHeight: 19 }}>
            {t('home.heroText')}
          </Txt>
        </View>
      </Animated.View>

      <Animated.View style={[{ marginTop: 2, marginBottom: 8 }, rise(entrance[2])]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => rootNav.navigate('NewRequest')}
          style={({ pressed }) => [styles.primaryAction, pressed && { transform: [{ scale: 0.985 }] }]}
        >
          <LinearGradient colors={['#1F73B8', '#012C4E']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.actionGradient}>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.shine,
                { transform: [{ translateX: shineValue.interpolate({ inputRange: [0, 1], outputRange: [-390, 390] }) }, { rotate: '18deg' }] },
              ]}
            />
            <View style={styles.actionIcon}>
              <FileCheck2 size={27} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt w="extra" size={17} color="#FFFFFF">{t('home.findTitle')}</Txt>
              <Txt size={12} color="#E8F0FA" style={{ marginTop: 4, lineHeight: 17 }}>{t('home.findSub')}</Txt>
            </View>
            <View style={styles.actionArrow}>
              <ArrowRight size={18} color="#FFFFFF" />
            </View>
          </LinearGradient>
        </Pressable>
      </Animated.View>

      <Animated.View style={[styles.section, rise(entrance[3])]}>
        <View style={styles.sectionTitleRow}>
          <View style={[styles.titleAccent, { backgroundColor: colors.blue }]} />
          <Txt w="extra" size={17} color={colors.text}>{t('home.howTitle')}</Txt>
        </View>
        <View style={styles.howRow}>
          {how.map((step) => (
            <View key={step.n} style={[styles.howCard, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
              <View style={[styles.stepNumber, { backgroundColor: colors.blue }]}>
                <Txt w="extra" size={13} color="#FFFFFF">{step.n}</Txt>
              </View>
              <Txt w="bold" size={12.5} color={colors.text} align="center" numberOfLines={2} style={{ minHeight: 32 }}>
                {step.h}
              </Txt>
              <Txt size={10.5} color={colors.textSec} align="center" style={{ lineHeight: 14 }}>
                {step.s}
              </Txt>
            </View>
          ))}
        </View>
      </Animated.View>

      <Animated.View style={[styles.section, rise(entrance[4])]}>
        <View style={styles.sectionTitleRow}>
          <View style={[styles.titleAccent, { backgroundColor: colors.blue }]} />
          <Txt w="extra" size={17} color={colors.text}>{t('home.servicesTitle')}</Txt>
        </View>
        <View style={styles.servicesGrid}>
          {services.map(({ key, Icon, title, desc, gradient, onPress }, index) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              onPress={onPress}
              style={({ pressed }) => [
                styles.serviceCard,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                pressed && { transform: [{ scale: 0.97 }] },
              ]}
            >
              <Animated.View style={floatStyle(index + 1, 5)}>
                <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.serviceIcon}>
                  <Icon size={22} color="#FFFFFF" />
                </LinearGradient>
              </Animated.View>
              <Txt w="extra" size={13} color={colors.text} style={{ marginBottom: 3 }}>{title}</Txt>
              <Txt size={11} color={colors.textSec} style={{ lineHeight: 15 }}>{desc}</Txt>
            </Pressable>
          ))}
        </View>
      </Animated.View>

      <Animated.View style={[styles.section, rise(entrance[5])]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => tabNav.navigate('Support')}
          style={({ pressed }) => [styles.whatsappCard, { backgroundColor: colors.surfaceElevated, borderColor: '#B8EAC9' }, pressed && { opacity: 0.85 }]}
        >
          <LinearGradient colors={['#25D366', '#128C7E']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.whatsappIcon}>
            <MessageCircle size={21} color="#FFFFFF" />
          </LinearGradient>
          <View style={{ flex: 1 }}>
            <Txt w="extra" size={14} color={colors.text}>{t('home.helpTitle')}</Txt>
            <Txt size={12} color={colors.textSec} style={{ marginTop: 3, lineHeight: 17 }}>{t('home.helpText')}</Txt>
          </View>
          <ChevronRight size={20} color="#128C7E" />
        </Pressable>
      </Animated.View>

      <Animated.View style={[styles.section, { marginTop: 2 }, rise(entrance[6])]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => rootNav.navigate('Notifications')}
          style={({ pressed }) => [styles.notificationCard, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && { opacity: 0.85 }]}
        >
          <View style={[styles.notificationIcon, { backgroundColor: colors.blueSoft }]}>
            <Bell size={18} color={colors.blue} />
          </View>
          <View style={{ flex: 1 }}>
            <Txt w="bold" size={13} color={colors.text}>{t('home.notifications')}</Txt>
            <Txt size={11.5} color={colors.textSec} style={{ marginTop: 2 }}>
              {notifications[0] ? t(notifications[0].titleKey, notifications[0].params ?? {}) : t('home.noNotifications')}
            </Txt>
          </View>
          <ChevronRight size={18} color={colors.textMuted} />
        </Pressable>
      </Animated.View>
    </Screen>
  );
}

const styles = {
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingVertical: 10,
    marginBottom: 12,
    gap: 12,
  },
  brand: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10 },
  headerActions: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 },
  avatar: { width: 40, height: 40, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const, elevation: 4 },
  hero: {
    minHeight: 188,
    borderRadius: 28,
    overflow: 'hidden' as const,
    paddingHorizontal: 20,
    paddingVertical: 21,
    marginBottom: 14,
    justifyContent: 'center' as const,
    elevation: 9,
    shadowColor: '#012C4E',
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },
  heroGradient: { position: 'absolute' as const, left: 0, right: 0, top: 0, bottom: 0 },
  heroCopy: { maxWidth: '76%' as const, zIndex: 2 },
  heroOrb: { position: 'absolute' as const, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.10)' },
  heroOrbOne: { width: 116, height: 116, end: -34, bottom: -42 },
  heroOrbTwo: { width: 66, height: 66, start: '42%' as const, top: -28, backgroundColor: 'rgba(255,255,255,0.08)' },
  heroOrbRed: { width: 72, height: 72, end: 70, bottom: -48, backgroundColor: 'rgba(189,34,29,0.30)' },
  floatingIcon: {
    position: 'absolute' as const,
    zIndex: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    elevation: 5,
  },
  floatOne: { width: 44, height: 44, end: 17, top: 16 },
  floatTwo: { width: 38, height: 38, end: 42, top: 60 }, // à côté du texte, sans le recouvrir
  floatThree: { width: 34, height: 34, end: 16, top: 91 },
  primaryAction: { borderRadius: 26, overflow: 'hidden' as const, elevation: 8, shadowColor: '#0B4A82', shadowOpacity: 0.25, shadowRadius: 15, shadowOffset: { width: 0, height: 8 } },
  actionGradient: { minHeight: 94, borderRadius: 26, padding: 16, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 13, overflow: 'hidden' as const },
  actionIcon: { width: 58, height: 58, borderRadius: 19, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: 'rgba(255,255,255,0.20)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.32)', elevation: 3 },
  actionArrow: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.20)', alignItems: 'center' as const, justifyContent: 'center' as const },
  shine: { position: 'absolute' as const, top: -40, bottom: -40, width: 65, backgroundColor: 'rgba(255,255,255,0.20)' },
  section: { marginTop: 18 },
  sectionTitleRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 9, marginBottom: 11 },
  titleAccent: { width: 4, height: 17, borderRadius: 3 },
  howRow: { flexDirection: 'row' as const, gap: 8 },
  howCard: { flex: 1, minHeight: 140, borderRadius: 20, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 12, alignItems: 'center' as const, gap: 6, elevation: 2, shadowColor: '#012C4E', shadowOpacity: 0.06, shadowRadius: 9, shadowOffset: { width: 0, height: 4 } },
  stepNumber: { width: 30, height: 30, borderRadius: 15, alignItems: 'center' as const, justifyContent: 'center' as const, marginBottom: 1, elevation: 3 },
  servicesGrid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 10, justifyContent: 'space-between' as const },
  serviceCard: { width: '47%' as const, minHeight: 138, borderRadius: 22, borderWidth: 1, padding: 13, elevation: 3, shadowColor: '#012C4E', shadowOpacity: 0.07, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  serviceIcon: { width: 46, height: 46, borderRadius: 15, alignItems: 'center' as const, justifyContent: 'center' as const, marginBottom: 10, elevation: 4 },
  whatsappCard: { minHeight: 76, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, padding: 14, borderRadius: 22, borderWidth: 1.5, elevation: 3, shadowColor: '#012C4E', shadowOpacity: 0.06, shadowRadius: 9, shadowOffset: { width: 0, height: 4 } },
  whatsappIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const, elevation: 4 },
  notificationCard: { minHeight: 66, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 11, padding: 13, borderRadius: 18, borderWidth: 1, elevation: 2 },
  notificationIcon: { width: 38, height: 38, borderRadius: 13, alignItems: 'center' as const, justifyContent: 'center' as const },
};
