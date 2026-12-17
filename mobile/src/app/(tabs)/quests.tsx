import { Text } from '../../components/ui/ThemedText';
import { Pressable, View } from 'react-native';
import { useTheme } from '../../components/ui/theme';
import type { Participation } from '../../quests/types';
import { router } from 'expo-router';
import { useCallback } from 'react';
import { api } from '../../api/client';
import { QuestList } from '../../components/quests/QuestLists';
import { QuestGate, QuestScreen } from '../../components/quests/QuestUI';
import { AppButton } from '../../components/ui/AppButton';
import type { QuestScope } from '../../quests/requests';

function ParticipationCard({ item }: { item: Participation }) {
  const { colors } = useTheme();
  const progress = item.total_steps > 0 ? Math.max(0, Math.min(1, item.completed_steps / item.total_steps)) : 0;
  return <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/quests/play/[participationId]', params: { participationId: item.id } })} style={({ pressed }) => ({ padding: 12, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 12, opacity: pressed ? .7 : 1 })}>
    <Text style={{ color: colors.primary, fontSize: 18, fontWeight: '700' }}>{item.title}</Text>
    <Text style={{ color: colors.secondary }}>{{ waiting: 'Ждём старта', active: 'В процессе', completed: 'Завершён', closed: 'Закрыт' }[item.status]} · {item.completed_steps} из {item.total_steps} заданий</Text>
    <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: item.total_steps, now: item.completed_steps }} style={{ height: 8, backgroundColor: colors.border, borderRadius: 8, overflow: 'hidden' }}><View style={{ width: `${progress * 100}%`, height: '100%', backgroundColor: colors.accent }} /></View>
    <Text style={{ color: colors.accent, fontWeight: '600' }}>Открыть квест →</Text>
  </Pressable>;
}
function MyQuests({ scope }: { scope: QuestScope }) {
  const loadPlay = useCallback((signal: AbortSignal, cursor?: string) =>
    scope.withAccess(auth => api.quests.participations(auth, cursor), signal), [scope]);
  const loadRuns = useCallback((signal: AbortSignal, cursor?: string) =>
    scope.withAccess(auth => api.quests.runs(auth, cursor), signal), [scope]);
  const loadRoutes = useCallback((signal: AbortSignal, cursor?: string) =>
    scope.withAccess(auth => api.quests.templates(auth, cursor), signal), [scope]);

  return <QuestScreen title="Фотоквесты" description="Ищите места по подсказкам или создайте свою прогулку.">
    <View style={{flexDirection: 'row', gap: 8}}><View style={{flex: 1}}><AppButton title="Присоединиться по коду" onPress={() => router.push('/quests/join')} /></View><View style={{flex: 1}}><AppButton title="Создать квест" variant="secondary" onPress={() => router.push('/quests/new')} /></View></View>
    <QuestList title="Прохожу" empty="Здесь будут ваши прогулки" load={loadPlay} render={item =>
      <ParticipationCard key={item.id} item={item} />}
    />
    <QuestList title="Организую" empty="Здесь будут запуски для групп" load={loadRuns} render={item =>
      <AppButton key={item.id} variant="secondary" title={`${item.title} · ${{ waiting: 'Ожидает старта', active: 'Идёт', finished: 'Завершён' }[item.status]}`}
        onPress={() => router.push({ pathname: '/quests/run/[runId]', params: { runId: item.id } })} />}
    />
    <QuestList title="Мои маршруты" empty="Здесь будут ваши шаблоны" load={loadRoutes} render={item =>
      <AppButton key={item.id} variant="secondary" title={`${item.title || 'Без названия'} · ${{ draft: 'Черновик', published: 'Опубликован', archived: 'Архив' }[item.status]}`}
        onPress={() => router.push({ pathname: '/quests/edit/[questId]', params: { questId: item.id } })} />}
    />
  </QuestScreen>;
}

export default function QuestTab() {
  return <QuestGate title="Фотоквесты">{scope => <MyQuests scope={scope} />}</QuestGate>;
}
