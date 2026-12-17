import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ThemeMode } from '../types';
import { darkColors, lightColors } from './tokens';
import type { Colors } from './tokens';

const KEY = 'tm_v1_theme';

interface ThemeValue {
  colors: Colors;
  mode: ThemeMode;
  dark: boolean;
}

interface ThemeSetterValue {
  setMode: (m: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeValue | null>(null);
const ThemeSetterContext = createContext<ThemeSetterValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('light');

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => {
        if (v === 'light' || v === 'dark' || v === 'auto') setModeState(v);
      })
      .catch(() => {});
  }, []);

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    AsyncStorage.setItem(KEY, m).catch(() => {});
  }, []);

  const dark = mode === 'auto' ? system === 'dark' : mode === 'dark';
  
  const themeValue = useMemo<ThemeValue>(
    () => ({ colors: dark ? darkColors : lightColors, mode, dark }),
    [dark, mode]
  );
  
  const setterValue = useMemo<ThemeSetterValue>(
    () => ({ setMode }),
    [setMode]
  );

  return (
    <ThemeContext.Provider value={themeValue}>
      <ThemeSetterContext.Provider value={setterValue}>
        {children}
      </ThemeSetterContext.Provider>
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeValue {
  const v = useContext(ThemeContext);
  if (!v) throw new Error('useTheme must be used inside ThemeProvider');
  return v;
}

export function useSetTheme(): ThemeSetterValue {
  const v = useContext(ThemeSetterContext);
  if (!v) throw new Error('useSetTheme must be used inside ThemeProvider');
  return v;
}
