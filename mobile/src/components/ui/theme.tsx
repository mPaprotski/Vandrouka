import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, useColorScheme } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { palettes } from '../../design/palettes';
export { palettes };
export type ThemePreference = 'system' | 'light' | 'dark';
type Theme = { colors: typeof palettes.light; dark: boolean; preference: ThemePreference; setPreference: (value: ThemePreference) => void; error?: string };
const Context = createContext<Theme>({ colors: palettes.light, dark: false, preference: 'system', setPreference: () => {} });
const key = 'vandrouka.theme.v1';
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setValue] = useState<ThemePreference>('system');
  const [error, setError] = useState<string>();
  const changed = useRef(false);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let alive = true;
    const read = Promise.resolve().then(() => Platform.OS === 'web' ? globalThis.localStorage?.getItem(key) : SecureStore.getItemAsync(key));
    void read.then(value => { if (alive && !changed.current && (value === 'light' || value === 'dark' || value === 'system')) setValue(value); }).catch(() => { if (alive) setError('Не удалось прочитать настройку темы.'); });
    return () => { alive = false; };
  }, []);
  function setPreference(value: ThemePreference) {
    changed.current = true; setValue(value); setError(undefined);
    writes.current = writes.current.then(async () => {
      if (Platform.OS === 'web') globalThis.localStorage?.setItem(key, value);
      else await SecureStore.setItemAsync(key, value);
    }).catch(() => setError('Тема применена, но сохранить выбор не удалось. Выберите тему ещё раз.'));
  }
  const dark = preference === 'dark' || (preference === 'system' && system === 'dark');
  return <Context.Provider value={{ colors: dark ? palettes.dark : palettes.light, dark, preference, setPreference, error }}>{children}</Context.Provider>;
}
export function useTheme() { return useContext(Context); }
