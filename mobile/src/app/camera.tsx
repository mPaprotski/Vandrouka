import {album, albumScope} from '../album/device';
import {PlacesMap} from '../components/PlacesMap';
import {getMapboxToken} from '../map/document';
import {useForegroundLocation} from '../hooks/useForegroundLocation';
import {CameraView,useCameraPermissions} from 'expo-camera';
import * as Crypto from 'expo-crypto';
import {router,useFocusEffect} from 'expo-router';
import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {AppState,Linking,Platform,Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {api} from '../api/client';
import {photoFile} from '../api/photoFile.native';
import {useSession} from '../auth/SessionProvider';
import type {SessionController} from '../auth/session';
import {AppButton} from '../components/ui/AppButton';
import {LoadingState} from '../components/ui/ContentState';
import {colors} from '../components/ui/theme';
import {getApiBaseUrl} from '../config/api';
import {secureCaptureStorage} from '../visits/attemptStorage';
import {locateForPhoto,removeLocalPhoto,takeVisitPhoto} from '../visits/native';
import {choosePictureSize} from '../visits/photo';
import {candidateStage,createNearbyController} from '../visits/nearby';

function NearbyCamera({owner,session}:{owner:number;session:SessionController}){
 const [flow]=useState(()=>createNearbyController({
  storage:secureCaptureStorage(getApiBaseUrl(),owner),key:Crypto.randomUUID,
  locate:async signal=>{const f=await locateForPhoto(signal);return {lat:f.latitude,lon:f.longitude,accuracy_m:f.accuracy!,observed_at:new Date(f.timestamp).toISOString()};},
  create:(id,location,signal)=>session.withAccess(token=>api.createCapture(id,location,token,{signal}),owner),
  get:(id,signal)=>session.withAccess(token=>api.getCapture(id,token,{signal}),owner),
  upload:(id,photo,signal)=>session.withAccess(token=>api.uploadCapture(id,{...photo,file:photoFile(photo.uri)},token,{signal}),owner),
  confirm:(id,place,signal)=>session.withAccess(token=>api.confirmCapture(id,place,token,{signal}),owner),
  settle:async(uri,result,name)=>{await album?.link(albumScope(owner),uri,result.visit.photo_id,name);},
  cancel:id=>session.withAccess(token=>api.cancelCapture(id,token),owner),removeLocal:removeLocalPhoto,
 }));
 const state=useSyncExternalStore(flow.subscribe,flow.getSnapshot,flow.getSnapshot);
 const [permission,requestPermission]=useCameraPermissions();
 const [active,setActive]=useState(AppState.currentState==='active');const [focused,setFocused]=useState(false);
 const [ready,setReady]=useState(false);const [size,setSize]=useState<string>();const [selected,setSelected]=useState<number>();const [error,setError]=useState<string>();
 const location=useForegroundLocation();
 const camera=useRef<CameraView>(null);const cameraEpoch=useRef(0);
 useFocusEffect(useCallback(()=>{setFocused(true);return()=>{setFocused(false);setReady(false);cameraEpoch.current++;flow.interrupt();};},[flow]));
 useEffect(()=>{void flow.restore();const listener=AppState.addEventListener('change',next=>{setActive(next==='active');if(next!=='active'){setReady(false);cameraEpoch.current++;flow.interrupt();}});return()=>{listener.remove();flow.dispose();};},[flow]);
 const cameraReady=async()=>{const epoch=++cameraEpoch.current;try{const sizes=await camera.current?.getAvailablePictureSizesAsync();if(epoch!==cameraEpoch.current)return;const next=choosePictureSize(sizes??[]);if(!next)throw Error('Камера не предложила подходящий размер снимка.');setSize(next);setReady(true);}catch(e){if(epoch===cameraEpoch.current)setError(e instanceof Error?e.message:'Камера недоступна.');}};
 const stage=candidateStage(state.attempt?.candidates??[],state.expanded);
 const busy=['capturing','sending','confirming','restoring'].includes(state.status);
 const reset=async()=>{if(await flow.reset()){setSelected(undefined);setError(undefined);setReady(false);}};
 const returnToMap=()=>{if(router.canGoBack())router.back();else router.replace('/explore');};
 const leave=async()=>{if(state.status==='confirmed'||await flow.reset())returnToMap();};
 return <SafeAreaView style={styles.screen}>
  <View style={styles.heading}><Text style={styles.title}>Фото места</Text><Pressable accessibilityRole="button" accessibilityLabel="Закрыть камеру" disabled={busy||state.locked} onPress={()=>void leave()} style={styles.close}><Text style={styles.title}>×</Text></Pressable></View>
  <View style={styles.viewfinder}>
   {permission?.granted&&active&&focused&&(state.status==='camera'||state.status==='capturing')&&<CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" mode="picture" pictureSize={size} onCameraReady={()=>void cameraReady()} onMountError={()=>setError('Камера недоступна. Закройте другие приложения с камерой.')} />}
   {state.status==='camera'&&!permission?.granted&&<View style={styles.center}><Text style={styles.light}>Разрешите камеру, чтобы сфотографировать место.</Text><AppButton title={permission?.canAskAgain===false?'Открыть настройки':'Разрешить камеру'} onPress={()=>{void (permission?.canAskAgain===false?Linking.openSettings():requestPermission()).catch(()=>setError('Не удалось открыть настройки камеры.'));}} /></View>}
   {!['camera','capturing'].includes(state.status)&&<PlacesMap token={getMapboxToken()} places={state.attempt?.candidates??[]} position={location.state.status==='success'?location.state.fix:null} onSelect={id=>{if(state.status==='choosing'&&stage.candidates.some(c=>c.id===id))setSelected(id);}} onShowList={()=>{}}/>}
  </View>
  <View style={styles.panel}>
   <View style={styles.handle}/>
   <ScrollView contentContainerStyle={styles.content}>
    {(error||state.message)&&<Text accessibilityRole="alert" style={styles.note}>{error??state.message}</Text>}
    {state.status==='camera'&&<><Text style={styles.note}>Снимок сохранится на устройстве и в Pictures/Vandrouka. Отправка начнётся автоматически. Точность GPS — до 30 м.</Text><AppButton title="Сделать снимок" disabled={!permission?.granted||!ready||!active||!focused} onPress={()=>void flow.capture(async()=>{if(!camera.current)throw Error('Камера недоступна.');return takeVisitPhoto(camera.current,owner);})}/></>}
    {busy&&<LoadingState message={state.status==='capturing'?'Получаем GPS и делаем снимок…':state.status==='confirming'?'Сохраняем посещение…':state.status==='restoring'?'Проверяем незавершённую съёмку…':'Отправляем фото и ищем места…'}/>}
    {state.status==='choosing'&&<>
     <Text accessibilityRole="header" style={styles.title}>{stage.expanded?'Посмотрим чуть дальше':'Что вы сфотографировали?'}</Text>
     <Text style={styles.note}>Места в пределах {stage.expanded?150:100} м</Text>
     {stage.candidates.map(c=><Pressable key={c.id} accessibilityRole="radio" accessibilityState={{checked:selected===c.id}} onPress={()=>setSelected(c.id)} style={[styles.candidate,selected===c.id&&styles.selected]}><Text style={styles.name}>{c.name}</Text><Text style={styles.note}>{Math.ceil(c.distance_m)} м · {selected===c.id?'◉':'○'}</Text></Pressable>)}
     <AppButton title="Подтвердить место" disabled={!selected||!stage.candidates.some(c=>c.id===selected)||!active} onPress={()=>selected&&void flow.confirm(selected)}/>
     <AppButton title="Ни одно из этих мест" variant="secondary" onPress={()=>{setSelected(undefined);flow.reject();}}/>
    </>}
    {state.status==='empty'&&<><Text style={styles.title}>Не нашли ваше место</Text><Text style={styles.note}>Попробуйте подойти ближе к достопримечательности и сделать новый снимок.</Text><AppButton title="Переснять" onPress={()=>void reset()}/><AppButton title="Вернуться к карте" variant="secondary" onPress={()=>void leave()}/></>}
    {state.status==='error'&&<><AppButton title={state.locked?'Проверить результат':'Повторить отправку'} disabled={!active} onPress={()=>void flow.retry()}/>{!state.locked&&<AppButton title="Переснять" variant="secondary" onPress={()=>void reset()}/>}</>}
    {state.status==='confirmed'&&<><Text style={styles.title}>Посещение сохранено</Text><Text style={styles.note}>{state.result?.xp_awarded===100?'Новое место — +100 XP':'Повторное посещение — 0 XP'}</Text><AppButton title="Вернуться к карте" onPress={returnToMap}/><AppButton title="Сделать ещё снимок" variant="secondary" onPress={()=>void reset()}/></>}
   </ScrollView>
  </View>
 </SafeAreaView>;
}
export default function CameraScreen(){
 const {state,controller}=useSession();
 if(Platform.OS==='web')return <SafeAreaView style={styles.content}><Text style={styles.title}>Камера доступна в приложении на телефоне.</Text><AppButton title="К карте" onPress={()=>router.back()}/></SafeAreaView>;
 if(state.status!=='authenticated')return <SafeAreaView style={styles.content}><Text style={styles.title}>Войдите, чтобы сохранить фото места</Text><AppButton title="Войти" onPress={()=>router.push('/auth')}/><AppButton title="К карте" variant="secondary" onPress={()=>router.back()}/></SafeAreaView>;
 return <NearbyCamera key={state.user.id} owner={state.user.id} session={controller}/>;
}
const styles=StyleSheet.create({screen:{flex:1,backgroundColor:colors.background},heading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:20},title:{fontSize:24,lineHeight:30,fontWeight:'700',color:colors.primary},close:{minWidth:48,minHeight:48,alignItems:'center',justifyContent:'center'},viewfinder:{flex:1,minHeight:140,backgroundColor:colors.primary},center:{flex:1,alignItems:'center',justifyContent:'center',padding:24,gap:12},light:{color:colors.background,fontSize:18,textAlign:'center'},panel:{maxHeight:'65%',borderTopLeftRadius:24,borderTopRightRadius:24,backgroundColor:colors.background,marginTop:-20,paddingTop:10},handle:{alignSelf:'center',width:40,height:4,borderRadius:2,backgroundColor:colors.border,marginBottom:8},content:{padding:20,gap:14},note:{fontSize:15,lineHeight:22,color:colors.secondary},candidate:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:16,borderRadius:16,borderWidth:1,borderColor:colors.border,backgroundColor:colors.surface,gap:10},selected:{borderColor:colors.primary,borderWidth:2},name:{flex:1,color:colors.primary,fontSize:16,fontWeight:'600'}});
