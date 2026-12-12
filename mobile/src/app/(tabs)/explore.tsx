import {useSession} from '../../auth/SessionProvider';
import type {SessionController} from '../../auth/session';
import {useVisitedPlaces} from '../../hooks/useVisitedPlaces';
import {filterVisited,type VisitFilter} from '../../exploration/visited';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets, SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../../api/client';
import { PlacesMap } from '../../components/PlacesMap';
import { AppButton } from '../../components/ui/AppButton';
import { ErrorState, LoadingState } from '../../components/ui/ContentState';
import { PlaceCard } from '../../components/ui/PlaceCard';
import { colors } from '../../components/ui/theme';
import {foregroundLocation} from '../../location/foreground';
import { useForegroundLocation } from '../../hooks/useForegroundLocation';
import { useApiResource } from '../../hooks/useApiResource';
import { demoPlaces } from '../../places/presentation';
import { getMapboxToken } from '../../map/document';

export default function ExploreScreen(){
 const {state,controller}=useSession();const owner=state.status==='authenticated'?state.user.id:null;
 return <ExploreContent key={owner??'public'} owner={owner} session={controller}/>;
}
function ExploreContent({owner,session}:{owner:number|null;session:SessionController}) {
  const visits=useVisitedPlaces(owner,session);
  const [visitFilter,setVisitFilter]=useState<VisitFilter>('all');
  const visitedIds=visits.state.status==='ready'?visits.state.ids:null;
  const [onlyDemo, setOnlyDemo] = useState(false);
  const [mode, setMode] = useState<'map' | 'list'>('map');
  const load = useCallback(async (signal: AbortSignal) => {
    const [places, categories] = await Promise.all([
      api.listPlaces('minsk', {}, { signal }), api.listCategories('minsk', { signal }),
    ]);
    return { places, categories };
  }, []);
  const { state, retry, data: catalog } = useApiResource(load);
  const select = useCallback((id: number) => router.push({ pathname: '/places/[id]', params: { id: String(id) } }), []);
  const places = catalog?.places;
  const curated = useMemo(() => demoPlaces(places ?? []), [places]);
  const visiblePlaces = useMemo(() => {
    const base = onlyDemo && curated.length > 0 ? curated : places ?? [];
    return filterVisited(base, visitedIds, visitedIds === null ? 'all' : visitFilter)
      .map(place => ({ ...place, ...(visitedIds === null ? {} : { visited: visitedIds.has(place.id) }) }));
  }, [places, curated, onlyDemo, visitedIds, visitFilter]);
  const token = getMapboxToken();
  const location = useForegroundLocation();
  const insets=useSafeAreaInsets();
  const [centerRequest,setCenterRequest]=useState(0);
  const [showOptions,setShowOptions]=useState(false);
  useEffect(()=>{void foregroundLocation.start(true);},[]); // Ask once on entry; updates continue in the foreground.
  const [settingsError, setSettingsError] = useState<string>();

  const pill=(title:string,onPress:()=>void,selected=false)=><Pressable accessibilityRole="button" accessibilityState={{selected}} onPress={onPress} style={[styles.pill,selected&&styles.activePill]}><Text style={[styles.pillText,selected&&styles.activeText]}>{title}</Text></Pressable>;
  return <SafeAreaView edges={['left','right']} style={styles.screen}>
    <View style={[styles.map,mode!=='map'&&styles.hidden]}>
      <PlacesMap position={location.state.status==='success'?location.state.fix:null} centerRequest={centerRequest} token={token} places={visiblePlaces} onSelect={select} onShowList={()=>setMode('list')}/>
    </View>
    {mode==='list'&&<FlatList data={visiblePlaces} keyExtractor={place=>String(place.id)} contentContainerStyle={[styles.list,{paddingTop:insets.top+190,paddingBottom:110}]} renderItem={({item:place})=><PlaceCard title={place.name} description={place.summary} cover={place.content?.cover} visited={place.visited} categories={place.categories.map(slug=>catalog?.categories.find(c=>c.slug===slug)?.name??slug)} onPress={()=>select(place.id)}/>}/>}
    <View pointerEvents="none" style={[styles.gradient,{height:insets.top+240}]}/>
    <View pointerEvents="box-none" style={[styles.toolbar,{paddingTop:insets.top+12}]}>
      <View style={styles.row}><Text accessibilityRole="header" style={styles.brand}>⌖ Вандроўка</Text>{pill(mode==='map'?'☷ Список':'⌖ Карта',()=>setMode(mode==='map'?'list':'map'))}</View>
      <View style={styles.row}><Text style={styles.city}>МИНСК</Text>{pill('Параметры',()=>setShowOptions(v=>!v))}</View>
      <View style={styles.row}>
        {([['all','Все'],['visited','Мои'],['unvisited','Новые']] as const).map(([value,label])=><View key={value}>{pill(label,()=>{if(owner===null&&value!=='all'){router.navigate('/profile');return;}setVisitFilter(value);setOnlyDemo(false);},visitFilter===value)}</View>)}
        <View style={{flex:1}}/>{pill('Прогулка',()=>router.push('/walks'))}
      </View>
      {showOptions&&<View style={styles.options}>
        {curated.length>0&&<AppButton title={onlyDemo?'Показать все места':'Подборка для первой прогулки'} variant="secondary" onPress={()=>setOnlyDemo(v=>!v)}/>}
        {owner!==null?<AppButton title="Обновить посещения" variant="secondary" loading={visits.state.status==='loading'} onPress={visits.retry}/>:<AppButton title="Войти для личной карты" onPress={()=>router.navigate('/profile')}/>}
        <AppButton title="Обновить места" variant="secondary" onPress={retry}/>
      </View>}
      {location.state.status==='error'&&<Pressable accessibilityRole="button" onPress={()=>{if(location.state.status==='error'&&location.state.blocked)void Linking.openSettings().catch(()=>setSettingsError('Откройте настройки геолокации вручную.'));else void location.locate();}} style={styles.notice}><Text style={styles.note}>{location.state.message} · Нажмите, чтобы повторить</Text></Pressable>}
      {settingsError&&<Text accessibilityRole="alert" style={styles.note}>{settingsError}</Text>}
      {state.status==='error'&&<View style={styles.notice}><ErrorState message={state.message} requestId={state.requestId} onRetry={retry}/></View>}
      {!catalog&&state.status==='loading'&&<LoadingState/>}
      {catalog&&visiblePlaces.length===0&&<View style={styles.notice}><Text style={styles.note}>По этому фильтру мест нет. Выберите «Все».</Text></View>}
    </View>
    <View pointerEvents="box-none" style={styles.bottom}>
      <Pressable accessibilityRole="button" accessibilityLabel="Открыть камеру" onPress={()=>router.push('/camera')} style={styles.camera}><Text style={styles.cameraText}>◎ Камера</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Показать моё положение" onPress={()=>{void location.locate();setCenterRequest(v=>v+1);}} style={styles.locate}><Text style={styles.locateText}>⌖</Text></Pressable>
    </View>
  </SafeAreaView>;
}

const styles=StyleSheet.create({
 screen:{flex:1,backgroundColor:colors.background},map:{position:'absolute',top:0,bottom:0,left:0,right:0},hidden:{display:'none'},
 gradient:{position:'absolute',top:0,left:0,right:0,experimental_backgroundImage:'linear-gradient(to bottom, rgba(247,244,236,0.98) 0%, rgba(247,244,236,0.90) 45%, rgba(247,244,236,0) 100%)'},
 toolbar:{position:'absolute',top:0,left:0,right:0,paddingHorizontal:18,gap:10},row:{flexDirection:'row',alignItems:'center',gap:6,justifyContent:'space-between'},
 brand:{flexShrink:1,fontSize:25,fontWeight:'700',color:colors.primary},city:{fontSize:12,letterSpacing:2,color:colors.secondary},
 pill:{minHeight:44,justifyContent:'center',paddingHorizontal:12,paddingVertical:8,borderRadius:24,borderWidth:1,borderColor:'rgba(213,220,207,0.7)',backgroundColor:'rgba(255,252,245,0.75)'},pillText:{fontSize:13,fontWeight:'600',color:colors.primary},activePill:{backgroundColor:'rgba(23,63,52,0.88)',borderColor:colors.primary},activeText:{color:colors.surface},
 options:{backgroundColor:'rgba(247,244,236,0.95)',borderRadius:18,padding:12,gap:10},notice:{padding:12,borderRadius:14,backgroundColor:'rgba(247,244,236,0.92)'},note:{color:colors.secondary,fontSize:13,lineHeight:19},
 bottom:{position:'absolute',bottom:100,left:20,right:20,flexDirection:'row',justifyContent:'center',alignItems:'center'},camera:{minHeight:56,paddingHorizontal:28,paddingVertical:14,borderRadius:32,backgroundColor:'rgba(23,63,52,0.92)',borderWidth:1,borderColor:'#FFFFFF77'},cameraText:{color:colors.surface,fontSize:19,fontWeight:'700'},locate:{position:'absolute',right:0,width:48,height:48,borderRadius:24,backgroundColor:'rgba(255,252,245,0.88)',justifyContent:'center',alignItems:'center'},locateText:{fontSize:28,color:colors.primary},list:{paddingHorizontal:18,gap:14},
});
