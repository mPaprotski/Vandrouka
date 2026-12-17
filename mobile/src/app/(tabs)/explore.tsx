import {usePendingPlaces} from '../../sync/engine';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { Text, TextInput } from '../../components/ui/ThemedText';
import { useMemo, useState } from 'react';
import { FlatList, Linking, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { usePlaces } from '../../places/usePlaces';
import { useSession } from '../../auth/SessionProvider';
import { PlacesMap } from '../../components/PlacesMap';
import { AppButton } from '../../components/ui/AppButton';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/ContentState';
import { PlaceCard } from '../../components/ui/PlaceCard';
import { useTheme } from '../../components/ui/theme';
import { filterVisited, type VisitFilter } from '../../exploration/visited';
import { useVisitedPlaces } from '../../hooks/useVisitedPlaces';
import { useForegroundLocation } from '../../hooks/useForegroundLocation';
import { distanceTo } from '../../places/nearby';
import { getMapboxToken } from '../../map/document';
export default function ExploreScreen() {
  const { state, controller } = useSession();
  const { filter: requestedFilter } = useLocalSearchParams<{ filter?: string }>();
  const owner = state.status === 'authenticated' ? state.user.id : null;
  return <ExploreContent key={`${owner ?? 'public'}:${requestedFilter ?? 'all'}`} owner={owner} session={controller} initialFilter={requestedFilter === 'visited' ? 'visited' : 'all'} />;
}
function ExploreContent({ owner, session, initialFilter }: { initialFilter: VisitFilter; owner: number | null; session: ReturnType<typeof useSession>['controller'] }) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const pendingPlaces=usePendingPlaces(owner);
  const visits = useVisitedPlaces(owner, session);
  const [filter, setFilter] = useState<VisitFilter>(initialFilter);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [mode, setMode] = useState<'map' | 'list'>('map');
  const [selected, setSelected] = useState<number>();
  const [settingsError, setSettingsError] = useState<string>();
  const catalog = usePlaces();
  const ids = useMemo(() => visits.state.status === 'ready' ? new Set([...visits.state.ids, ...pendingPlaces]) : null, [visits.state,pendingPlaces]);
  const places = useMemo(() => filterVisited(catalog.data ?? [], ids, ids ? filter : 'all')
    .filter(place => `${place.name} ${place.summary} ${place.address ?? ''}`.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')))
    .map(place => ({ ...place,  ...(ids ? { visited: ids.has(place.id) } : {}), selected: place.id === selected })), [catalog.data, ids, filter, query, selected]);
  const place = places.find(item => item.id === selected);
  const location = useForegroundLocation();
  const [centerRequest, setCenterRequest] = useState(0);
  const open = (id: number) => router.push({ pathname: '/places/[id]', params: { id: String(id) } });
  const token = getMapboxToken();
  const chip = (active: boolean) => ({ backgroundColor: active ? colors.action : colors.surface, borderWidth: 1, borderColor: active ? colors.action : colors.border, borderRadius: 6, paddingVertical: 8, paddingHorizontal: 12, minHeight: 48, justifyContent: 'center' as const });
  return <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}>
    <View style={{ flex: 1 }}>
      {mode === 'map' && <PlacesMap centerRequest={centerRequest} topInset={120} token={token} places={places} onSelect={setSelected} onShowList={() => setMode('list')} />}
      <View style={{ ...(mode === 'map' ? { position: 'absolute' as const, top: 12, left: 12, right: 12, zIndex: 1 } : { margin: 12 }), gap: 8, display: place && mode === 'map' ? 'none' : 'flex' }}>
        <View style={{ flexDirection: 'row', alignSelf: 'center', width: 220, padding: 3, backgroundColor: colors.surface, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}>
          {(['map', 'list'] as const).map(value => <Pressable key={value} accessibilityRole="button" accessibilityState={{selected: mode === value}} onPress={() => setMode(value)} style={{flex: 1, minHeight: 44, borderRadius: 8, backgroundColor: mode === value ? colors.action : 'transparent', justifyContent: 'center', alignItems: 'center'}}><Text style={{fontSize: 13, fontWeight: '600', color: mode === value ? colors.onAction : colors.primary}}>{value === 'map' ? 'Карта' : 'Список'}</Text></Pressable>)}
        </View>
        {searchOpen && <View style={{ backgroundColor: colors.surface, borderRadius: 6 }}>
          <TextInput autoFocus value={query} onChangeText={setQuery} placeholder="Куда отправимся?" placeholderTextColor={colors.secondary} accessibilityLabel="Поиск мест" returnKeyType="search" style={{ minHeight: 48, color: colors.primary, fontSize: 14 }} />
        </View>}
        {owner !== null && visits.state.status === 'loading' && <Text style={{ color: colors.primary, backgroundColor: colors.surface, padding: 8, borderRadius: 10 }}>Загружаем личную карту…</Text>}
        {catalog.offline && <Pressable onPress={catalog.retry} accessibilityRole="button" style={chip(false)}><Text style={{ color: colors.primary }}>Места с устройства · Обновить</Text></Pressable>}
        {visits.state.status === 'error' && <Pressable accessibilityRole="button" onPress={visits.retry} style={chip(false)}><Text style={{ color: colors.error }}>{visits.state.message} · Повторить</Text></Pressable>}
      </View>
      {mode === 'list' && catalog.data && <FlatList style={{flex: 1}} initialNumToRender={3} maxToRenderPerBatch={3} windowSize={3} data={places} keyExtractor={item => String(item.id)} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12, gap: 12 }}
        renderItem={({ item }) => <PlaceCard distance={location.state.status === 'success' ? distanceTo(location.state.fix, item) : undefined} place={item} photo={owner !== null && visits.state.status === 'ready' && visits.state.photos.has(item.id) ? { id: visits.state.photos.get(item.id)!, owner, session } : undefined} visited={item.visited} onPress={() => open(item.id)} />} ListEmptyComponent={<EmptyState title="Места не найдены" description="Попробуйте другой запрос или фильтр." />} />}
      {!catalog.data && (mode === 'list' || catalog.state.status === 'error') && <View style={{ flex: 1, padding: 16, justifyContent: 'center' }}>{catalog.state.status === 'error' ? <ErrorState message={catalog.state.message} onRetry={catalog.retry} /> : <LoadingState />}</View>}
      <Animated.View key={mode === 'map' && place ? place.id : 'filters'} pointerEvents="box-none"
        entering={place && mode === 'map' && !reducedMotion ? FadeIn.duration(180) : undefined}
        style={place && mode === 'map'
          ? { position: 'absolute', bottom: 16, left: 12, right: 12, gap: 16, maxHeight: '90%' }
          : { paddingHorizontal: 12, paddingVertical: 8, gap: 8, backgroundColor: colors.background }}>
        {location.state.status === 'error' && <View style={{ padding: 12, borderRadius: 14, backgroundColor: colors.surface, gap: 8 }}><Text accessibilityRole="alert" style={{ color: colors.error }}>{location.state.message}</Text>{location.state.blocked && <AppButton title="Настройки геолокации" onPress={() => void Linking.openSettings().catch(() => setSettingsError('Не удалось открыть настройки.'))} />}</View>}
        {settingsError && <Text style={{ color: colors.error, backgroundColor: colors.surface }}>{settingsError}</Text>}
        {(!place || mode === 'list') && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap: 8}} style={{flexGrow: 0}}>
          <Pressable accessibilityRole="button" accessibilityState={{expanded: searchOpen}} onPress={() => setSearchOpen(old => !old)} style={chip(searchOpen)}><Text style={{color: searchOpen ? colors.onAction : colors.primary}}>Поиск</Text></Pressable>
          {([['all', 'Все'], ['visited', 'Мои места'], ['unvisited', 'Новые']] as const).map(([value, label]) => <Pressable key={value} accessibilityRole="button" accessibilityState={{selected: filter === value, disabled: owner !== null && !ids && value !== 'all'}} disabled={owner !== null && !ids && value !== 'all'} onPress={() => {if (owner === null && value !== 'all') router.navigate('/profile'); else {setFilter(value);setSelected(undefined);}}} style={chip(filter === value)}><Text style={{color: filter === value ? colors.onAction : colors.primary}}>{label}</Text></Pressable>)}
          <Pressable accessibilityRole="button" onPress={() => router.push('/walks')} style={chip(false)}><Text style={{color: colors.primary}}>Прогулка</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Моё местоположение" onPress={() => { setCenterRequest(n => n + 1); void location.locate(); }} style={chip(false)}><Text style={{color: colors.primary}}>Моё положение</Text></Pressable>
        </ScrollView>}
        {place && mode === 'map' && <ScrollView style={{ flexShrink: 1, flexGrow: 0 }}><PlaceCard place={place} photo={owner !== null && visits.state.status === 'ready' && visits.state.photos.has(place.id) ? { id: visits.state.photos.get(place.id)!, owner, session } : undefined} visited={place.visited} onPress={() => open(place.id)} hideAction /></ScrollView>}
        {place && mode === 'map' && <View style={{flexDirection: 'row', gap: 8}}><View style={{flex: 1}}><AppButton title="Подробнее" onPress={() => open(place.id)} /></View><View style={{flex: 1}}><AppButton title="Закрыть" variant="secondary" onPress={() => setSelected(undefined)} /></View></View>}
      </Animated.View>
    </View>
  </SafeAreaView>;
}
