import { Text } from '../../components/ui/ThemedText';
import { Tabs } from 'expo-router';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useReducedMotion } from 'react-native-reanimated';
import { NavigationIcon } from '../../components/ui/NavigationIcon';
import { useTheme } from '../../components/ui/theme';
export const unstable_settings = { anchor: 'explore' };
export default function MainTabs() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const barWidth = Math.min(width - 24, 640);
  const cellWidth = (barWidth - 8) / 5;
  return <Tabs backBehavior="initialRoute" tabBar={({ state, descriptors, emitter, navigateToTab }) =>
    <View style={{ backgroundColor: colors.background, paddingBottom: Math.max(insets.bottom, 16), paddingHorizontal: 12, paddingTop: 8, alignItems: 'center' }}>
      <View style={{ backgroundColor: colors.surface, borderRadius: 12, width: barWidth, height: 64, flexDirection: 'row', padding: 4 }}>
        <Animated.View pointerEvents="none" style={{ position: 'absolute', top: 4, left: 4, width: cellWidth, height: 56, borderRadius: 8, backgroundColor: colors.action,
          transform: [{ translateX: state.index * cellWidth }], transitionProperty: 'transform', transitionDuration: reducedMotion ? 0 : 280 }} />
        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const color = focused ? colors.onAction : colors.primary;
          return <Pressable testID={`tab-${route.name}`} key={route.key} accessibilityRole="tab" accessibilityLabel={descriptors[route.key].options.title} accessibilityState={{ selected: focused }}
            onPress={() => { const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true }); if (!focused && !event.defaultPrevented) navigateToTab(route.key); }}
            onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
            style={({ pressed }) => ({ flex: 1, height: 56, alignItems: 'center', justifyContent: 'center', gap: 4, opacity: pressed ? .65 : 1 })}>
            <View style={{ width: 23, height: 23, justifyContent: 'center', alignItems: 'center' }}><NavigationIcon name={route.name} activeRoute={state.routes[state.index].name} /></View>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.85} style={{ textAlign: 'center', fontSize: width < 350 ? 9 : 9.5, lineHeight: 13, fontWeight: focused ? '700' : '500', color }}>{descriptors[route.key].options.title}</Text>
          </Pressable>;
        })}
      </View>
    </View>} screenOptions={{ animation: 'none', headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.primary, sceneStyle: { backgroundColor: colors.background } }}>
    <Tabs.Screen name="explore" options={{ title: 'Карта', headerShown: false }} />
    <Tabs.Screen name="visits" options={{ title: 'Посещения', headerShown: false }} />
    <Tabs.Screen name="camera" options={{ title: 'Камера', headerShown: false }} />
    <Tabs.Screen name="quests" options={{ title: 'Квесты', headerShown: false }} />
    <Tabs.Screen name="profile" options={{ title: 'Профиль', headerShown: false }} />
  </Tabs>;
}
