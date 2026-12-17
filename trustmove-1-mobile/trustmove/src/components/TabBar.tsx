import React from 'react';
import { Pressable, View } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { FileText, Home, Inbox, LayoutDashboard, MessageCircle, User } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../hooks/useLang';
import { Txt } from './Txt';

const ICONS: Record<string, React.ComponentType<{ size?: number; color?: string }>> = {
  ClientHome: Home,
  ClientRequests: FileText,
  ClientProfile: User,
  ProDashboard: LayoutDashboard,
  ProRequests: Inbox,
  Support: MessageCircle,
  ProProfile: User,
};

/** Barre d'onglets flottante (fond opaque : fiable sur Android, RTL géré par `direction`). */
export function TabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const { colors } = useTheme();
  const { dir } = useLang();
  const insets = useSafeAreaInsets();
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 16, right: 16, bottom: Math.max(insets.bottom, 12), direction: dir }}
    >
      <View
        style={{
          flexDirection: 'row', backgroundColor: colors.surfaceElevated, borderRadius: 28, padding: 6, borderWidth: 1,
          borderColor: colors.border, elevation: 10, shadowColor: colors.shadow, shadowOpacity: 0.16, shadowRadius: 16,
          shadowOffset: { width: 0, height: 6 },
        }}
      >
        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const Icon = ICONS[route.name] ?? Home;
          const label = descriptors[route.key].options.title ?? route.name;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="button"
              accessibilityState={{ selected: focused }}
              onPress={() => {
                const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!focused && !e.defaultPrevented) navigation.navigate(route.name as never);
              }}
              style={{
                flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, borderRadius: 22, gap: 2,
                backgroundColor: focused ? colors.blueSoft : 'transparent',
              }}
            >
              <Icon size={22} color={focused ? colors.blue : colors.textMuted} />
              <Txt w={focused ? 'bold' : 'medium'} size={10.5} color={focused ? colors.blue : colors.textMuted} numberOfLines={1} align="center">
                {label}
              </Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
