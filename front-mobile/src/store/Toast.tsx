import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2, AlertCircle, Info } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { Txt } from '../components/Txt';

interface ToastItem { title: string; sub?: string; kind: 'ok' | 'error' | 'info' }
interface Ctx { show: (title: string, sub?: string, kind?: 'ok' | 'error' | 'info') => void }
const ToastCtx = createContext<Ctx>({ show: () => {} });
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const { dir } = useLang();
  const insets = useSafeAreaInsets();
  const [item, setItem] = useState<ToastItem | null>(null);
  const op = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    Animated.timing(op, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => setItem(null));
  }, [op]);

  const show = useCallback(
    (title: string, sub?: string, kind: 'ok' | 'error' | 'info' = 'ok') => {
      if (timer.current) clearTimeout(timer.current);
      setItem({ title, sub, kind });
      Animated.timing(op, { toValue: 1, duration: 180, useNativeDriver: true }).start();
      timer.current = setTimeout(hide, 2800);
    },
    [hide, op],
  );

  const c = item?.kind === 'error' ? colors.danger : item?.kind === 'info' ? colors.blue : colors.ok;
  return (
    <ToastCtx.Provider value={{ show }}>
      {children}
      {item && (
        <Animated.View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 8, opacity: op }]}>
          <Pressable
            onPress={hide}
            style={[styles.box, { backgroundColor: colors.surfaceElevated, borderColor: c, direction: dir, shadowColor: colors.shadow }]}
          >
            {item.kind === 'error' ? <AlertCircle size={22} color={c} /> : item.kind === 'info' ? <Info size={22} color={c} /> : <CheckCircle2 size={22} color={c} />}
            <View style={{ flex: 1 }}>
              <Txt w="bold" size={14}>{item.title}</Txt>
              {!!item.sub && <Txt size={12} color={colors.textSec}>{item.sub}</Txt>}
            </View>
          </Pressable>
        </Animated.View>
      )}
    </ToastCtx.Provider>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, zIndex: 999 },
  box: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, borderWidth: 1.5,
    elevation: 8, shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
  },
});
