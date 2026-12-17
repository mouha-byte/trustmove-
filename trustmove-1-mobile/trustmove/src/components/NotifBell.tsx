import React from 'react';
import { Pressable, View } from 'react-native';
import { Bell } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTheme } from '../theme/ThemeProvider';
import { useApp } from '../store/AppContext';
import { Txt } from './Txt';
import type { RootStackParamList } from '../navigation/types';

export function NotifBell() {
  const { colors } = useTheme();
  const { unread } = useApp();
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return (
    <Pressable
      onPress={() => nav.navigate('Notifications')}
      style={{ width: 44, height: 44, borderRadius: 15, backgroundColor: colors.surfaceElevated, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}
    >
      <Bell size={20} color={colors.text} />
      {unread > 0 && (
        <View style={{ position: 'absolute', top: -4, end: -4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: colors.carmine, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
          <Txt w="bold" size={10} color="#FFFFFF" align="center" style={{ lineHeight: 13 }}>{unread > 9 ? '9+' : unread}</Txt>
        </View>
      )}
    </Pressable>
  );
}
