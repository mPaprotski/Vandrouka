import {SyncPanel} from './SyncPanel';
import {album} from '../album/device';
import {DeviceAlbum} from './DeviceAlbum';
import { loadPreview } from '../places/catalogReads';
import { useCallback, useState } from 'react';
import { AppState, FlatList, View } from 'react-native';
import { useFocusEffect, router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type HistoryItem, type Place } from '../api/client';
import type { SessionController } from '../auth/session';
import {visitHistory} from '../storage/history';
import { visitDateLabel } from '../history/photo';
import { useCachedResource } from '../storage/useCachedResource';
import { DetailSheet } from './DetailSheet';
import { PlaceOverview } from './PlaceOverview';
import { PrivatePhoto } from './PrivatePhoto';
import { VisitDeletion } from './VisitDeletion';
import { AppButton } from './ui/AppButton';
import { EmptyState, ErrorState, LoadingState } from './ui/ContentState';
import { Text } from './ui/ThemedText';
import { useTheme } from './ui/theme';
function HistoryCard({ item, owner, session, refresh }: { item: HistoryItem; owner: number; session: SessionController; refresh: () => void }) {
  const [manage, setManage] = useState(false);
  const load = useCallback((signal: AbortSignal) => item.place_active ? loadPreview(() => api.getPlace(String(item.place_id), { signal, timeoutMs: 10000 }), signal) : Promise.resolve(null), [item.place_id, item.place_active]);
  const resource = useCachedResource(null,'place:'+item.place_id+(item.place_active?'':':inactive'),load);
  const fallback: Place = { id: item.place_id, name: item.place_name, slug: '', city: 'minsk', summary: !item.place_active ? 'Место больше недоступно в каталоге.' : resource.state.status === 'error' ? 'Не удалось получить сводку. Обновите данные места.' : 'Загружаем сводку места…', lat: 0, lon: 0, categories: [] };
  useFocusEffect(useCallback(() => {
    const listener = AppState.addEventListener('change', state => { if (state !== 'active') setManage(false); });
    return () => { listener.remove(); setManage(false); };
  }, []));
  return <>
    <PlaceOverview summaryLimit={100} style={{ width: '100%', maxWidth: 640, alignSelf: 'center' }} place={resource.data ?? fallback} details={resource.data ?? undefined} timezone={item.timezone}
      photo={item.photo_id ? { id: item.photo_id, owner, session } : undefined}
      status={`${visitDateLabel(item.captured_at, item.confirmed_at, item.timezone)} · ${item.xp_awarded ? `+${item.xp_awarded} XP` : '0 XP'}`}
      footer={<View style={{ gap: 6 }}>
        {resource.state.status === 'error' && <AppButton title="Обновить часы и стоимость" variant="secondary" onPress={resource.retry} />}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {item.place_active && <View style={{ flex: 1 }}><AppButton title="О месте" variant="secondary" onPress={() => router.push({ pathname: '/places/[id]', params: { id: item.place_id } })} /></View>}
          <View style={{ flex: 1 }}><AppButton title="Управление" variant="secondary" onPress={() => setManage(true)} /></View>
        </View>
      </View>} />
    {manage && <DetailSheet visible={manage} onClose={() => setManage(false)}>
      <Text style={{ fontSize: 20, fontWeight: '700' }}>{item.place_name}</Text>
      {!item.place_active && <Text>Место больше недоступно в каталоге.</Text>}
      {item.photo_id ? <PrivatePhoto id={item.photo_id} owner={owner} session={session} style={{ width: '100%', height: 240 }} /> : <Text>Личного фото нет</Text>}
      <VisitDeletion id={item.id} photo={item.photo_id} owner={owner} session={session} onRemoved={() => { setManage(false); refresh(); }} />
    </DetailSheet>}
  </>;
}
export function HistoryList({ owner, session }: { owner: number; session: SessionController }) {
  const { colors } = useTheme();
  const [showAlbum,setShowAlbum]=useState(false);
  const load=useCallback((signal:AbortSignal)=>visitHistory(owner,session,signal),[owner,session]);
  const {state,retry:refresh,data}=useCachedResource(owner,'visits',load);
  if(showAlbum)return <DeviceAlbum owner={owner} onBack={()=>setShowAlbum(false)}/>;
  return <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}><FlatList
    data={data??[]} keyExtractor={item => String(item.id)} contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: 24, width: '100%', maxWidth: 720, alignSelf: 'center' }}
    initialNumToRender={3} maxToRenderPerBatch={3} windowSize={3}
    refreshing={state.status === 'loading'} onRefresh={refresh}
    ListHeaderComponent={<View style={{ gap: 8 }}><Text style={{ fontSize: 24, fontWeight: '700' }}>Посещения</Text><SyncPanel compact owner={owner} session={session}/>{album && <AppButton title="Снимки на устройстве" variant="secondary" onPress={()=>setShowAlbum(true)}/>}<View style={{ flexDirection: 'row', gap: 8 }}><View style={{ flex: 1 }}><AppButton title="История" onPress={refresh} /></View><View style={{ flex: 1 }}><AppButton title="На карте" variant="secondary" onPress={() => router.navigate({ pathname: '/explore', params: { filter: 'visited' } })} /></View></View></View>}
    ListEmptyComponent={state.status === 'loading' ? <LoadingState message="Загружаем посещения…" /> : state.status === 'error' ? <ErrorState message={state.message} requestId={state.requestId} onRetry={refresh} /> : <EmptyState title="Пока нет открытий" description="Посетите место и подтвердите посещение с фотографией." action={<AppButton title="Открыть карту" onPress={() => router.navigate('/explore')} />} />}
    renderItem={({ item }) => <HistoryCard item={item} owner={owner} session={session} refresh={refresh} />}
  /></SafeAreaView>;
}
