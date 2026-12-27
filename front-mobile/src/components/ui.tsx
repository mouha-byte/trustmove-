import React, { forwardRef, memo, useState } from 'react';
import {
  ActivityIndicator, Modal, Pressable, StyleProp, StyleSheet, TextInput, TextInputProps, View, ViewStyle,
} from 'react-native';
import { KeyboardAvoidingView, KeyboardAwareScrollView, KeyboardStickyView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ArrowRight, Eye, EyeOff, X } from 'lucide-react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { fontFamily, radius, TAB_BAR_SPACE } from '../theme/tokens';
import { Txt } from './Txt';

/* ── Écran ── */
interface ScreenProps {
  children: React.ReactNode;
  scroll?: boolean;
  tabBar?: boolean;
  padded?: boolean;
  footer?: React.ReactNode;
  keyboard?: boolean;
  floatingAction?: React.ReactNode;
  refreshControl?: React.ReactElement;
}
/** Bottom space a scrollable body must reserve: tab-bar screens clear the
 *  floating TabBar, stack screens clear the system navigation bar. Shared by
 *  Screen's ScrollView and by screens that render their own FlatList. */
export function useScreenBottomPadding(tabBar = false, extra = 0): number {
  const insets = useSafeAreaInsets();
  return (tabBar ? TAB_BAR_SPACE : insets.bottom + 24) + extra;
}

const Screen = memo(function Screen({ children, scroll = true, tabBar = false, padded = true, footer, floatingAction, refreshControl, keyboard = true }: ScreenProps) {
  const { colors } = useTheme();
  const { dir } = useLang();
  const insets = useSafeAreaInsets();
  const bottom = useScreenBottomPadding(tabBar, floatingAction ? 72 : 0);
  const typing = useKeyboardState((s) => s.isVisible);
  // Android is edge-to-edge (RN 0.88 / Expo 58): the window is no longer
  // resized when the keyboard opens, so `softwareKeyboardLayoutMode: "resize"`
  // has no effect. KeyboardAwareScrollView (react-native-keyboard-controller)
  // adds the keyboard height as scrollable space and scrolls the focused field
  // into view on both platforms.
  const body = scroll ? (
    <KeyboardAwareScrollView
      style={{ flex: 1 }}
      enabled={keyboard}
      bottomOffset={24}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, paddingHorizontal: padded ? 18 : 0, paddingBottom: bottom, paddingTop: 8 }}
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
    >
      {children}
    </KeyboardAwareScrollView>
  ) : (
    <View style={{ flex: 1, paddingHorizontal: padded ? 18 : 0 }}>{children}</View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, direction: dir, paddingTop: insets.top }}>
      {body}
      {!!footer && <KeyboardStickyView enabled={keyboard}>{footer}</KeyboardStickyView>}
      {!!floatingAction && !typing && (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 18, right: 18, bottom: tabBar ? TAB_BAR_SPACE + 12 : insets.bottom + 12, alignItems: 'flex-end', zIndex: 20 }}>
          {floatingAction}
        </View>
      )}
    </View>
  );
});
export { Screen };

/* ── En-tête ── */
const Header = memo(function Header({
  title, subtitle, onBack, right,
}: { title: string; subtitle?: string; onBack?: () => void; right?: React.ReactNode }) {
  const { colors } = useTheme();
  const { rtl, t } = useLang();
  const Arrow = rtl ? ArrowRight : ArrowLeft;
  return (
    <View style={styles.header}>
      {onBack && (
        <Pressable
          onPress={onBack}
          accessibilityLabel={t('common.back')}
          style={[styles.iconBtn, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}
          hitSlop={8}
        >
          <Arrow size={20} color={colors.text} />
        </Pressable>
      )}
      <View style={{ flex: 1 }}>
        <Txt w="extra" size={22}>{title}</Txt>
        {!!subtitle && <Txt size={12.5} color={colors.textSec}>{subtitle}</Txt>}
      </View>
      {right}
    </View>
  );
});
export { Header };

/* ── Carte ── */
const Card = memo(function Card({ children, style, onPress, accent }: {
  children: React.ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; accent?: string;
}) {
  const { colors } = useTheme();
  const base: ViewStyle = {
    backgroundColor: colors.surface, borderColor: accent ?? colors.border, borderWidth: accent ? 1.5 : 1,
    borderRadius: radius.card, padding: 16, shadowColor: colors.shadow,
  };
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [base, styles.shadow, { opacity: pressed ? 0.85 : 1 }, style]}>
        {children}
      </Pressable>
    );
  }
  return <View style={[base, styles.shadow, style]}>{children}</View>;
});
export { Card };

/* ── Bouton ── */
interface BtnProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'whatsapp' | 'ghost';
  icon?: React.ReactNode;
  loading?: boolean;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}
const Button = memo(function Button({ label, onPress, variant = 'primary', icon, loading, disabled, small, style, accessibilityLabel }: BtnProps) {
  const { colors } = useTheme();
  const off = disabled || loading;
  const h = small ? 42 : 54;
  const common: ViewStyle = {
    height: h, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center',
    flexDirection: 'row', gap: 8, paddingHorizontal: 18, opacity: off ? 0.55 : 1,
  };
  const content = (fg: string) => (
    <>
      {loading ? <ActivityIndicator color={fg} /> : icon}
      <Txt w="bold" size={small ? 13.5 : 15} color={fg}>{label}</Txt>
    </>
  );
  if (variant === 'primary') {
    return (
      <Pressable onPress={onPress} disabled={off} accessibilityLabel={accessibilityLabel} style={[{ borderRadius: radius.button }, style]}>
        <LinearGradient colors={[colors.blue, colors.navy]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={common}>
          {content('#FFFFFF')}
        </LinearGradient>
      </Pressable>
    );
  }
  const map = {
    secondary: { bg: colors.blueSoft, fg: colors.blue, bd: colors.blueSoft },
    danger: { bg: colors.dangerSoft, fg: colors.danger, bd: colors.dangerSoft },
    whatsapp: { bg: colors.whatsapp, fg: '#FFFFFF', bd: colors.whatsapp },
    ghost: { bg: 'transparent', fg: colors.textSec, bd: colors.border },
  }[variant];
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityLabel={accessibilityLabel}
      style={[common, { backgroundColor: map.bg, borderColor: map.bd, borderWidth: 1 }, style]}
    >
      {content(map.fg)}
    </Pressable>
  );
});
export { Button };

/* ── Champ de saisie ── */
interface InputProps extends TextInputProps {
  label?: string;
  error?: string | null;
  hint?: string;
  /** Show a +216-style badge before the field (e.g. country calling code). */
  prefix?: React.ReactNode;
  /** Render an eye toggle that switches secureTextEntry on/off. */
  secureToggle?: boolean;
}
type TextInputInstance = React.ComponentRef<typeof TextInput>;
const Input = memo(forwardRef<TextInputInstance, InputProps>(function Input(
  { label, error, hint, prefix, secureToggle, style, secureTextEntry, ...rest }, ref,
) {
  const { colors } = useTheme();
  const { lang, rtl, t } = useLang();
  const [visible, setVisible] = useState(false);
  const adorn = !!prefix || !!secureToggle;
  const field = (
    <TextInput
      ref={ref}
      placeholderTextColor={colors.textMuted}
      {...rest}
      secureTextEntry={secureToggle ? !visible : secureTextEntry}
      style={[
        {
          backgroundColor: colors.fieldBg, borderColor: error ? colors.danger : colors.fieldBorder, borderWidth: 1.2,
          borderRadius: radius.input, paddingHorizontal: 14, paddingVertical: rest.multiline ? 12 : 0,
          minHeight: rest.multiline ? 96 : 50, color: colors.text, fontSize: 15,
          fontFamily: fontFamily(lang, 'medium'), textAlign: rtl ? 'right' : 'left',
          writingDirection: rtl ? 'rtl' : 'ltr', textAlignVertical: rest.multiline ? 'top' : 'center',
        },
        adorn && { flex: 1 },
        style,
      ]}
    />
  );
  return (
    <View style={{ gap: 6 }}>
      {!!label && <Txt w="semibold" size={13} color={colors.textSec}>{label}</Txt>}
      {adorn ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {prefix}
          {field}
          {!!secureToggle && (
            <Pressable
              onPress={() => setVisible((v) => !v)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={visible ? t('auth.hidePassword') : t('auth.showPassword')}
              style={{ padding: 4 }}
            >
              {visible
                ? <EyeOff size={20} color={colors.textMuted} />
                : <Eye size={20} color={colors.textMuted} />}
            </Pressable>
          )}
        </View>
      ) : field}
      {!!hint && !error && <Txt size={11.5} color={colors.textMuted}>{hint}</Txt>}
      {!!error && <Txt size={12} color={colors.danger}>{error}</Txt>}
    </View>
  );
}));
export { Input };

/* ── Sélecteur segmenté ── */
interface SegmentedProps<T extends string> {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}

function SegmentedInner<T extends string>({ value, options, onChange }: SegmentedProps<T>) {
  const { colors } = useTheme();
  return (
    <View style={[styles.seg, { backgroundColor: colors.fieldBg, borderColor: colors.fieldBorder }]}>
      {options.map((o) => {
        const active = o.id === value;
        return (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            style={[styles.segItem, active && { backgroundColor: colors.blue }]}
          >
            <Txt w="bold" size={12.5} color={active ? '#FFFFFF' : colors.textSec} align="center" numberOfLines={1}>
              {o.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

const Segmented = memo(SegmentedInner) as <T extends string>(props: SegmentedProps<T>) => React.ReactElement | null;
export { Segmented };

/* ── Chip (sélection multiple / filtres) ── */
const Chip = memo(function Chip({ label, active, onPress, icon }: {
  label: string; active?: boolean; onPress?: () => void; icon?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.chip,
        { backgroundColor: active ? colors.blue : colors.surfaceElevated, borderColor: active ? colors.blue : colors.border },
      ]}
    >
      {icon}
      <Txt w="semibold" size={12.5} color={active ? '#FFFFFF' : colors.textSec}>{label}</Txt>
    </Pressable>
  );
});
export { Chip };

/* ── Badge d'état ── */
export type Tone = 'ok' | 'warn' | 'danger' | 'blue' | 'muted';
const Badge = memo(function Badge({ label, tone = 'blue', icon }: { label: string; tone?: Tone; icon?: React.ReactNode }) {
  const { colors } = useTheme();
  const map: Record<Tone, { bg: string; fg: string }> = {
    ok: { bg: colors.okSoft, fg: colors.ok },
    warn: { bg: colors.warnSoft, fg: colors.warn },
    danger: { bg: colors.dangerSoft, fg: colors.danger },
    blue: { bg: colors.blueSoft, fg: colors.blue },
    muted: { bg: colors.fieldBg, fg: colors.textSec },
  };
  return (
    <View style={[styles.badge, { backgroundColor: map[tone].bg }]}>
      {icon}
      <Txt w="bold" size={11.5} color={map[tone].fg} style={{ flexShrink: 1 }}>{label}</Txt>
    </View>
  );
});
export { Badge };

/* ── État vide ── */
const Empty = memo(function Empty({ icon, title, text, action }: {
  icon: React.ReactNode; title: string; text?: string; action?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: 10, paddingVertical: 36, paddingHorizontal: 12 }}>
      <View style={[styles.emptyIcon, { backgroundColor: colors.blueSoft }]}>{icon}</View>
      <Txt w="bold" size={16} align="center">{title}</Txt>
      {!!text && <Txt size={13} color={colors.textSec} align="center">{text}</Txt>}
      {action}
    </View>
  );
});
export { Empty };

/* ── Chargement ── */
const Loading = memo(function Loading({ label }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ paddingVertical: 28, alignItems: 'center', gap: 10 }}>
      <ActivityIndicator color={colors.blue} />
      {!!label && <Txt size={12.5} color={colors.textSec}>{label}</Txt>}
    </View>
  );
});
export { Loading };

/* ── Feuille modale (bottom sheet) ── */
const Sheet = memo(function Sheet({ visible, onClose, title, children }: {
  visible: boolean; onClose: () => void; title: string; children: React.ReactNode;
}) {
  const { colors } = useTheme();
  const { dir } = useLang();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={{ flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' }}>
          <Pressable style={{ flex: 1 }} onPress={onClose} />
          <View
            style={{
              backgroundColor: colors.surfaceElevated, borderTopLeftRadius: 28, borderTopRightRadius: 28, direction: dir,
              maxHeight: '88%', paddingBottom: insets.bottom + 16,
            }}
          >
            <View style={styles.sheetHead}>
              <View style={{ flex: 1 }}>
                <Txt w="extra" size={17}>{title}</Txt>
              </View>
              <Pressable onPress={onClose} hitSlop={10} style={[styles.iconBtn, { backgroundColor: colors.fieldBg, borderColor: colors.border }]}>
                <X size={18} color={colors.text} />
              </Pressable>
            </View>
            <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" bottomOffset={16} contentContainerStyle={{ padding: 18, paddingTop: 4, gap: 14 }}>
              {children}
            </KeyboardAwareScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
});
export { Sheet };

const Section = memo(function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={{ gap: 10, marginTop: 18 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Txt w="extra" size={16}>{title}</Txt>
        {right}
      </View>
      {children}
    </View>
  );
});
export { Section };

const Row = memo(function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 5 }}>
      <Txt size={13} color={colors.textSec}>{label}</Txt>
      <Txt w="semibold" size={13} color={color} style={{ flexShrink: 1 }} align="right">{value}</Txt>
    </View>
  );
});
export { Row };

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 8, paddingBottom: 14 },
  iconBtn: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  shadow: { elevation: 2, shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 3 } },
  seg: { flexDirection: 'row', borderRadius: 14, borderWidth: 1, padding: 3 },
  segItem: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 11, paddingHorizontal: 6 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, minHeight: 38,
    borderRadius: 999, borderWidth: 1,
  },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, alignSelf: 'flex-start', flexShrink: 1 },
  emptyIcon: { width: 68, height: 68, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 18, paddingBottom: 10 },
});
