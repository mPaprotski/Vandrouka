import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { AppState, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../../../api/client';
import { useSession } from '../../../auth/SessionProvider';
import type { SessionController } from '../../../auth/session';
import { SectionScreen } from '../../../components/SectionScreen';
import { AppButton } from '../../../components/ui/AppButton';
import { ErrorState, LoadingState } from '../../../components/ui/ContentState';
import { colors } from '../../../components/ui/theme';
import { createHistoryController } from '../../../history/controller';
import { usePrivateResource } from '../../../hooks/usePrivateResource';
import type { WalkSummary } from '../../../walks/diaryDecode';
import { duration, distance, walkTime } from '../../../walks/format';

export default function WalkHistory() {
  const { state, controller } = useSession();
  if (state.status === 'authenticated') return <OwnedHistory key={state.user.id} owner={state.user.id} session={controller} />;
  return <SectionScreen title="Мои прогулки">
    {state.status === 'loading' && <LoadingState message="Проверяем сессию…" />}
    {state.status === 'error' && <ErrorState message={state.message} requestId={state.requestId} onRetry={() => void controller.resume()} />}
    {state.status === 'guest' && <><Text>Войдите, чтобы открыть дневник прогулок.</Text><AppButton title="Войти" onPress={() => router.push('/auth')} /></>}
  </SectionScreen>;
}

function OwnedHistory({ owner, session }: { owner: number; session: SessionController }) {
  const [controller] = useState(() => createHistoryController<WalkSummary>(async (cursor, signal) => {
    const page = await session.withAccess(token => api.walks.list(token, cursor, { signal }), owner);
    return { visits: page.walks, next_cursor: page.next_cursor };
  }));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const loadCurrent = useCallback((signal: AbortSignal) => session.withAccess(token => api.walks.current(token, { signal }), owner), [owner, session]);
  const current = usePrivateResource(loadCurrent);
  const walk = current.state.status === 'success' && current.state.data?.status !== 'finished' ? current.state.data : null;
  useFocusEffect(useCallback(() => {
    let active = false;
    const update = (value: string | null | undefined) => {
      const next = value === 'active';
      if (next === active) return;
      active = next;
      if (next) void controller.refresh(); else controller.suspend();
    };
    update(AppState.currentState);
    const listener = AppState.addEventListener('change', update);
    return () => { listener.remove(); controller.suspend(); };
  }, [controller]));

  return <SafeAreaView edges={['left', 'right']} style={styles.screen}><FlatList
    data={state.items}
    keyExtractor={item => item.id}
    initialNumToRender={6}
    maxToRenderPerBatch={6}
    windowSize={5}
    contentContainerStyle={styles.list}
    ListHeaderComponent={<View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>Мои прогулки</Text>
      {walk ? <View style={styles.card}>
        <Text style={styles.name}>{walk.status === 'paused' ? 'Прогулка на паузе' : 'Текущая прогулка'}</Text>
        <Text style={styles.text}>{walkTime(walk.started_at, walk.timezone)}</Text>
        <Text style={styles.text}>Посещено {walk.stops.filter(stop => stop.completed).length} из {walk.stops.length} мест</Text>
        <AppButton title="Продолжить прогулку" onPress={() => router.navigate('/walks/active')} />
      </View> : <AppButton title="Открыть сохранённую прогулку" variant="secondary" onPress={() => router.navigate('/walks/active')} />}
      <AppButton title="Обновить дневник" variant="secondary" disabled={state.status === 'loading' || state.loadingMore}
        onPress={() => { void controller.refresh(); current.retry(); }} />
    </View>}
    ListEmptyComponent={state.status === 'idle' || state.status === 'loading'
      ? <LoadingState message="Загружаем прогулки…" />
      : state.status === 'error'
        ? <ErrorState message={state.message} requestId={state.requestId} onRetry={() => void controller.refresh()} />
        : <Text style={styles.text}>Завершённых прогулок пока нет.</Text>}
    renderItem={({ item: walk }) => <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.name}>{walk.city === 'minsk' ? 'Минск' : walk.city} · {walk.travel_mode === 'cycling' ? 'На велосипеде' : 'Пешком'}</Text>
      <Text style={styles.text}>{walkTime(walk.started_at, walk.timezone)}</Text>
      <Text style={styles.text}>{duration(walk.elapsed_ms / 1000)} без пауз · {walk.completed} из {walk.stops_count} мест</Text>
      <Text style={styles.text}>Длина маршрута по плану — {distance(walk.distance_m)}</Text>
      <AppButton title="Открыть прогулку" accessibilityLabel={`Открыть прогулку ${walkTime(walk.started_at, walk.timezone)}`}
        variant="secondary" onPress={() => router.push({ pathname: '/walks/history/[id]', params: { id: walk.id } })} />
    </View>}
    ListFooterComponent={<View style={styles.header}>
      {state.moreError && <Text accessibilityRole="alert" style={styles.error}>{state.moreError}</Text>}
      {state.next && <AppButton title={state.moreError ? 'Повторить загрузку страницы' : 'Показать ещё'} loading={state.loadingMore} onPress={() => void controller.more()} />}
      <AppButton title="Спланировать прогулку" variant="secondary" onPress={() => router.push('/walks')} />
    </View>}
  /></SafeAreaView>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { padding: 26, gap: 16, paddingBottom: 32, width: '100%', maxWidth: 560, alignSelf: 'center' },
  header: { gap: 16 },
  card: { padding: 20, gap: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { fontSize: 30, fontWeight: '700', color: colors.primary },
  name: { fontSize: 20, fontWeight: '600', color: colors.primary },
  text: { fontSize: 16, lineHeight: 24, color: colors.secondary },
  error: { fontSize: 16, lineHeight: 24, color: colors.error },
});
