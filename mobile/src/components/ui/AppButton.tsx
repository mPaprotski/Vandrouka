import { Text } from './ThemedText';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { useTheme } from './theme';

export type AppButtonProps = {
  title: string;
  testID?: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  accessibilityLabel?: string;
  expanded?: boolean;
  variant?: 'primary' | 'secondary' | 'accent';
};

export function AppButton({
  title, testID, onPress, disabled = false, loading = false,
  accessibilityLabel, expanded, variant = 'primary',
}: AppButtonProps) {
  const { colors } = useTheme();
  const styles = useStyles();

  const unavailable = disabled || loading;
  const foreground = variant === 'secondary' ? colors.primary : colors.onAction;

  return (
    <Pressable
      testID={testID ?? accessibilityLabel ?? title}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: unavailable, busy: loading, expanded }}
      disabled={unavailable}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === 'secondary' && styles.secondary,
        pressed && variant !== 'secondary' && { backgroundColor: colors.pressed, borderColor: colors.pressed },
        unavailable && styles.disabled,
        pressed && variant === 'secondary' && styles.pressed,
      ]}
    >
      {loading && <ActivityIndicator color={foreground} accessible={false} />}
      <Text style={[styles.title, { color: foreground }]}>{title}</Text>
    </Pressable>
  );
}

function useStyles() { const { colors } = useTheme(); return StyleSheet.create({
  button: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 6, backgroundColor: colors.action, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderColor: colors.action },
  secondary: { backgroundColor: colors.surface, borderColor: colors.border },
  title: { flexShrink: 1, textAlign: 'center', fontSize: 14, lineHeight: 20, fontWeight: '500' },
  disabled: { opacity: 0.5 },
  pressed: { backgroundColor: colors.tinted },
}); }
