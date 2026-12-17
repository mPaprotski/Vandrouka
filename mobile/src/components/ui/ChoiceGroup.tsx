import { Pressable, useWindowDimensions, View } from 'react-native';
import { Text } from './ThemedText';
import { useTheme } from './theme';

type Props<T extends string> = {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T | readonly T[];
  onSelect: (value: T) => void;
  disabled?: boolean;
  columns?: number;
};

export function ChoiceGroup<T extends string>({ label, options, value, onSelect, disabled, columns = options.length }: Props<T>) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const count = width / fontScale < 310 ? 1 : columns;
  const multiple = typeof value !== 'string';
  return <View accessibilityLabel={label} style={{ gap: 8 }}>
    {Array.from({ length: Math.ceil(options.length / count) }, (_, row) =>
      <View key={row} style={{ flexDirection: 'row', gap: 6 }}>
        {options.slice(row * count, (row + 1) * count).map(([id, title]) => {
          const selected = typeof value === 'string' ? id === value : value.includes(id);
          return <Pressable key={id} accessibilityRole={multiple ? 'checkbox' : 'radio'}
            accessibilityState={{ checked: selected, disabled }} disabled={disabled}
            onPress={() => onSelect(id)} style={({ pressed }) => ({
              flex: 1, minHeight: 48, paddingVertical: 6, paddingHorizontal: 3,
              justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderRadius: 6,
              borderColor: selected ? colors.action : colors.border, opacity: disabled ? 0.5 : 1,
              backgroundColor: selected ? (pressed ? colors.pressed : colors.action) : (pressed ? colors.tinted : colors.surface),
            })}>
            <Text style={{ textAlign: 'center', fontWeight: '500', fontSize: 14, lineHeight: 20,
              color: selected ? colors.onAction : colors.primary }}>{title}</Text>
          </Pressable>;
        })}
      </View>)}
  </View>;
}
