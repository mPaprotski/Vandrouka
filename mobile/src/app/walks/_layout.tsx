import { Text } from '../../components/ui/ThemedText';
import { useTheme } from '../../components/ui/theme';
import { router, Stack } from 'expo-router';
import { resultTransition } from '../../walks/resultScreen';
import { Platform, Pressable } from 'react-native';
import { WalkProvider } from '../../walks/WalkProvider';
export default function WalkLayout() {
  const { colors } = useTheme();
  return <WalkProvider><Stack screenOptions={{ headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.primary, contentStyle: { backgroundColor: colors.background } }}>
    <Stack.Screen name="index" options={{ title: 'Параметры прогулки', headerLeft: () => <Pressable accessibilityRole="button" accessibilityLabel="Назад к местам" style={{ minHeight: 44, justifyContent: 'center', paddingRight: 16 }} onPress={() => router.canGoBack() ? router.back() : router.replace('/explore')}><Text style={{ color: colors.primary }}>‹ Назад</Text></Pressable> }} />
    <Stack.Screen name="variants" options={{ ...resultTransition(Platform.OS), title: 'Варианты прогулки' }} />
    <Stack.Screen name="preview" options={{ ...resultTransition(Platform.OS), title: 'Маршрут прогулки' }} />
    <Stack.Screen name="history/index" options={{ title: 'Мои прогулки' }} />
    <Stack.Screen name="history/[id]" options={{ title: 'Дневник прогулки' }} />
    <Stack.Screen name="active" options={{ title: 'Моя прогулка' }} />
  </Stack></WalkProvider>;
}
