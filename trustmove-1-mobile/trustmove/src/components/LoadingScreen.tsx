import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';

/** Delay before the spinner appears: a start that is fast enough never shows it. */
const SPINNER_DELAY_MS = 400;

/**
 * Startup screen, shown only while the app actually has something to wait for.
 * No fixed delay, no fade: as soon as `authReady` is true the app is shown.
 * If the wait goes past SPINNER_DELAY_MS, a spinner and a message appear so the
 * user can see something is loading (instead of a bar that fills then stalls).
 */
export function LoadingScreen({ onFinish, authReady = false }: { onFinish?: () => void; authReady?: boolean }) {
  const { colors } = useTheme();
  const { t } = useLang();
  const [slow, setSlow] = useState(false);

  // The parent may pass a new `onFinish` on every render: keep the latest in a
  // ref so a re-render can never cancel or repeat the call.
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SPINNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (authReady) onFinishRef.current?.();
  }, [authReady]);

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <View style={styles.center}>
        <View style={styles.logoWrap}>
          <Image source={require('../../assets/logo.jpeg')} style={styles.logo} resizeMode="contain" />
        </View>
        <Text style={[styles.brand, { color: colors.navy }]}>Trust<Text style={{ color: colors.carmine }}>Move</Text></Text>
        <View style={styles.status}>
          {slow && (
            <>
              <ActivityIndicator color={colors.blue} />
              <Text style={[styles.msg, { color: colors.textSec }]}>{t('loadingPage.message')}</Text>
            </>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center', gap: 18 },
  logoWrap: {
    width: 150, height: 150, borderRadius: 34, backgroundColor: '#FFFFFF',
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#0B4A82', shadowOpacity: 0.22, shadowRadius: 24, shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  logo: { width: 118, height: 118 },
  brand: { fontSize: 34, fontWeight: '800', letterSpacing: -0.5 },
  // Fixed height so the logo does not jump when the spinner appears.
  status: { height: 56, alignItems: 'center', justifyContent: 'flex-start', gap: 8 },
  msg: { fontSize: 14 },
});
