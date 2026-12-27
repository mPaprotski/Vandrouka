import { ChoiceGroup } from '../components/ui/ChoiceGroup';
import { requireOptionalNativeModule } from 'expo';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Linking, Modal, ScrollView, View } from 'react-native';
import { useSession } from '../auth/SessionProvider';
import { AppButton } from '../components/ui/AppButton';
import { Text } from '../components/ui/ThemedText';
import { useTheme } from '../components/ui/theme';
import { mapOwner, type Choice } from './provider';

export const archive = requireOptionalNativeModule<{
  supportsYandex: boolean;
  isMapTest: boolean;
  tile: (z: number, x: number, y: number) => Promise<string>;
}>('VandroukaMaps');
export const apiKey = archive?.supportsYandex ? process.env.EXPO_PUBLIC_YANDEX_MAPKIT_KEY?.trim() : undefined;

const initialChoice: Choice = archive?.isMapTest ? 'offline' : 'ask';

type Decision = { canChoose: boolean; choice: Choice; choose: (value: Choice) => void };
const Context = createContext<Decision>({ canChoose: false, choice: 'offline', choose: () => {} });
export const useMapDecision = () => useContext(Context);

export function MapConsentProvider({ children }: { children: ReactNode }) {
  const { state } = useSession();
  const owner = mapOwner(state);
  const [decision, setDecision] = useState<{owner: string | null; choice: Choice}>({ owner, choice: initialChoice });
  // Reset on logout or account change without remounting the router.
  if (decision.owner !== owner) setDecision({ owner, choice: initialChoice });
  const choice = !apiKey || !owner || owner !== decision.owner ? 'offline' : decision.choice;
  return <Context.Provider value={{ canChoose: !!apiKey && !!owner, choice, choose: value => setDecision({ owner, choice: value }) }}>
    {children}
  </Context.Provider>;
}

function Options() {
  const { choose, choice } = useMapDecision();
  const { colors } = useTheme();
  const [error, setError] = useState(false);
  const link = (url: string) => {
    setError(false);
    void Linking.openURL(url).catch(() => setError(true));
  };
  return <View style={{ gap: 12 }}>
    <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600' }}>Карта прогулки</Text>
    <Text style={{ lineHeight: 21 }}>Карта Беларуси доступна без интернета. Яндекс Карты можно включить до закрытия приложения или смены аккаунта. Выбор можно изменить в профиле.</Text>
    <Text style={{ lineHeight: 21 }}>Нажимая «Согласен, включить Яндекс Карты», я соглашаюсь на сбор, передачу Яндексу и хранение на его серверах IP-адреса, идентификатора устройства и данных о местоположении для работы карты.</Text>
    <Text accessibilityRole="link" style={{color: colors.action, textDecorationLine: 'underline'}} onPress={() => link('https://yandex.ru/legal/maps_termsofuse')}>Условия использования сервиса Яндекс.Карты</Text>
    <Text accessibilityRole="link" style={{color: colors.action, textDecorationLine: 'underline'}} onPress={() => link('https://yandex.ru/legal/confidential')}>Политика конфиденциальности Яндекса</Text>
    {error && <Text accessibilityRole="alert">Не удалось открыть ссылку.</Text>}
    <AppButton title={choice === 'yandex' ? 'Отозвать согласие и перейти на офлайн-карту' : 'Использовать офлайн-карту'} onPress={() => choose('offline')} />
    {choice !== 'yandex' && <AppButton variant="secondary" title="Согласен, включить Яндекс Карты" onPress={() => choose('yandex')} />}
  </View>;
}

export function MapSettings() {
  const { choice, choose, canChoose } = useMapDecision();
  if (!canChoose) return null;
  if (!archive?.isMapTest) return <Options />;
  return <View style={{ gap: 10 }}>
    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600' }}>Карта</Text>
    <ChoiceGroup<'offline' | 'yandex'> label="Карта" value={choice === 'yandex' ? 'yandex' : 'offline'}
      options={[['offline', 'Офлайн-карта'], ['yandex', 'Яндекс Карты']]} onSelect={choose} />
  </View>;
}

export function MapPrompt() {
  const { choose } = useMapDecision();
  const { colors } = useTheme();
  return <Modal transparent animationType="fade" onRequestClose={() => choose('offline')}>
    <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.scrim, padding: 18 }}>
      <ScrollView style={{ flexGrow: 0, maxHeight: '85%', borderRadius: 18, backgroundColor: colors.surface }} contentContainerStyle={{ padding: 18 }}>
        <Options />
      </ScrollView>
    </View>
  </Modal>;
}
