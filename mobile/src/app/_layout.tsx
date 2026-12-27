import { MapConsentProvider } from '../map/MapConsent';
import {OfflineSync} from '../sync/engine';
import { PTSerif_700Bold } from '@expo-google-fonts/pt-serif/700Bold';
import { useFonts } from 'expo-font';
import { GolosText_400Regular } from '@expo-google-fonts/golos-text/400Regular';
import { GolosText_500Medium } from '@expo-google-fonts/golos-text/500Medium';
import { GolosText_700Bold } from '@expo-google-fonts/golos-text/700Bold';
import { Text } from '../components/ui/ThemedText';
import { ThemeProvider, useTheme } from '../components/ui/theme';
import { LocationTracking } from '../hooks/useForegroundLocation';
import { BackgroundWalkTracking } from '../location/background';
import { WalkSync } from '../walks/WalkSync';
import { SessionProvider } from '../auth/SessionProvider';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Pressable } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

function BackButton() {
 const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Назад к местам"
      hitSlop={12}
      onPress={() => router.canGoBack() ? router.back() : router.replace('/explore')}
      style={{ minHeight: 44, justifyContent: 'center', paddingRight: 16 }}
    >
      <Text style={{ color: colors.primary, fontSize: 14 }}>‹ Назад</Text>
    </Pressable>
  );
}

export default function RootLayout() {
 const [loaded, error] = useFonts({PTSerif_700Bold, GolosText_400Regular, GolosText_500Medium, GolosText_700Bold});
 if (!loaded && !error) return null;
 return <ThemeProvider><RootNavigation /></ThemeProvider>; }
function RootNavigation() {
 const { colors, dark } = useTheme();
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <MapConsentProvider>
        <LocationTracking />
        <BackgroundWalkTracking />
        <WalkSync />
        <OfflineSync />
 <StatusBar style={dark ? "light" : "dark"} />
      <Stack screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTitleStyle: { fontSize: 18, fontFamily: 'GolosText_700Bold' },
        headerTintColor: colors.primary,
        contentStyle: { backgroundColor: colors.background },
      }}>
        <Stack.Screen name="walks" options={{ headerShown: false }} />
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="quests" options={{ headerShown: false }} />
        <Stack.Screen name="places/[id]" options={{ title: 'Место', headerLeft: () => <BackButton /> }} />
        <Stack.Screen name="capture/[id]" options={{title:"Фото места",headerLeft:()=> <BackButton />}} />
        <Stack.Screen name="auth-check" options={{ title: 'Проверка OAuth', headerLeft: () => <BackButton /> }} />
        <Stack.Screen name="auth-return" options={{ title: 'Завершение входа' }} />
        <Stack.Screen name="account-methods" options={{ title: 'Способы входа' }} />
        <Stack.Screen name="register" options={{ title: 'Регистрация', headerLeft: () => <BackButton /> }} />
        <Stack.Screen name="auth" options={{title:'Вход в Вандроўку',headerLeft:()=> <BackButton />}} />
      </Stack>
      </MapConsentProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
