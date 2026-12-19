import { useSegments } from 'expo-router';
import { Text } from './ui/ThemedText';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from './ui/theme';

export function SectionScreen({ title, onTitleLayout, description, children, footer, scroll = true, city = null }: {
  title: string; onTitleLayout?: () => void; description?: string; children?: ReactNode; footer?: ReactNode; scroll?: boolean; city?: string | null;
}) {
const styles = useStyles();
const segments = useSegments();

  return (
    <SafeAreaView edges={segments[0] === '(tabs)' ? ['top', 'left', 'right'] : ['left', 'right', ...(footer ? ['bottom' as const] : [])]} style={styles.screen}>
      {scroll ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {city ? <Text style={styles.city}>{city}</Text> : null}
        <Text onLayout={onTitleLayout} accessibilityRole="header" style={styles.title}>{title}</Text>
        {description ? <Text style={styles.description}>{description}</Text> : null}
        {children}
      </ScrollView> : <View style={[styles.content, {flex: 1}]}>
        {city ? <Text style={styles.city}>{city}</Text> : null}
        <Text onLayout={onTitleLayout} accessibilityRole="header" style={styles.title}>{title}</Text>
        {description ? <Text style={styles.description}>{description}</Text> : null}
        {children}
      </View>}
      {footer && <View style={[styles.content, {paddingTop: 8}]}>{footer}</View>}
    </SafeAreaView>
  );
}

export function useSectionStyles() { const { colors } = useTheme(); return StyleSheet.create({
  note: { color: colors.secondary, fontSize: 14, lineHeight: 22, marginTop: 12 },
}); }

function useStyles() { const { colors } = useTheme(); return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 12, gap: 12, maxWidth: 640, width: '100%', alignSelf: 'center' },
  city: { color: colors.accent, fontSize: 12, fontWeight: '500', letterSpacing: 1.1 },
  title: { color: colors.primary, fontSize: 24, lineHeight: 32, fontWeight: '700' },
  description: { color: colors.secondary, fontSize: 16, lineHeight: 24 },
}); }
