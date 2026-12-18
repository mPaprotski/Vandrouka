import {queueVisit,synchronize} from '../../sync/engine';
import {saveCapture} from '../../visits/shutter';
import {useForegroundLocation} from '../../hooks/useForegroundLocation';
import {walkStorage} from '../../walks/storage';
import {initialPlaces} from '../../places/catalog';
import bundled from '../../places/minsk.json';
import {archive} from '../../album/archive';
import { Text } from '../../components/ui/ThemedText';
import * as Crypto from 'expo-crypto';
import { getApiBaseUrl } from '../../config/api';
import { secureAttemptStorage } from '../../visits/attemptStorage';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, StyleSheet, View, ScrollView, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {readSnapshot} from '../../storage/database';
import { api, type Place } from '../../api/client';
import { useSession } from '../../auth/SessionProvider';
import type { SessionController } from '../../auth/session';
import { SectionScreen, useSectionStyles } from '../../components/SectionScreen';
import { AppButton } from '../../components/ui/AppButton';
import { ErrorState, LoadingState } from '../../components/ui/ContentState';
import { useTheme } from '../../components/ui/theme';
import { useCachedResource } from '../../storage/useCachedResource';
import { locateForPhoto, removeLocalPhoto, takeLocalPhoto } from '../../visits/native';
import { choosePictureSize } from '../../visits/photo';

function PhotoDraft({placeId,owner,session,walkId}:{placeId:number;owner:number;session:SessionController;walkId?:string}){
const styles = useStyles();
const sectionStyles = useSectionStyles();

 const [permission,requestPermission]=useCameraPermissions();
 const [focused,setFocused]=useState(false);
 const [active,setActive]=useState(AppState.currentState==='active');
 const [size,setSize]=useState<string>();
 const [ready,setReady]=useState(false);
 const [cameraError,setCameraError]=useState<string>();
 const [asking,setAsking]=useState(false);
 const [cameraKey,setCameraKey]=useState(0);
 const gps=useForegroundLocation();
 const shot=useRef<AbortController|null>(null);
 const [saving,setSaving]=useState(false);
 const [notice,setNotice]=useState('');
 const visible=useRef(false);
 async function capture(){
  const view=camera.current;
  if(!view||shot.current||!ready||!active||!focused)return;
  const controller=new AbortController();
  shot.current=controller;
  setSaving(true);setNotice('');
  try{
   await saveCapture({
    key:Crypto.randomUUID(),place:placeId,captured:Date.now(),
    fix:gps.state.status==='success'?gps.state.fix:undefined,
    take:()=>takeLocalPhoto(view),locate:locateForPhoto,
    valid:()=>{const current=session.getSnapshot();return current.status==='authenticated'&&current.user.id===owner;},
    walk:async()=>{
     if(walkId)return walkId;
     const walk=await walkStorage(owner).read().catch(()=>null);
     return walk?.status==='active'&&walk.variant.stops.some(s=>s.place_id===placeId)?walk.id:undefined;
    },
    archive:uri=>archive(owner,uri,'Место №'+placeId).catch(()=>{throw Error('Не удалось сохранить фото. Проверьте свободное место.');}),
    removeTemp:removeLocalPhoto,
    save:item=>queueVisit(owner,item,session).catch(()=>{throw Error('Фото сохранено, но посещение не записано. Проверьте память устройства.');}),
   },controller);
   if(visible.current){
    if(router.canGoBack())router.back();else router.replace('/explore');
   }
  }catch(error){
   if(visible.current)setNotice(error instanceof Error?error.message:'Не удалось сохранить снимок.');
  }finally{shot.current=null;setSaving(false);}
 }
 // Recover a confirmation already submitted by a pre-0.2.4 client using its original key.
 useEffect(()=>{
  const storage=secureAttemptStorage(getApiBaseUrl(),owner,placeId);
  void storage.read().then(async previous=>{
   if(!previous)return;
   const result=await session.withAccess(token=>api.confirmVisit(placeId,previous.key,previous.input,token,{timeoutMs:60000}),owner);
   if(result.visit.photo_id===previous.photo.id&&result.visit.place_id===placeId){
    await storage.write(null,previous.key);
    void synchronize(owner,session,false).catch(()=>{});
   }
  }).catch(()=>{});
 },[owner,placeId,session]);
 const camera=useRef<CameraView>(null);
 const cameraEpoch=useRef(0);
 useFocusEffect(useCallback(()=>{
  visible.current=true;setFocused(true);
  return()=>{visible.current=false;setFocused(false);setReady(false);cameraEpoch.current++;};
 },[]));
 useEffect(()=>{
  const listener=AppState.addEventListener('change',next=>{
   setActive(next==='active');if(next!=='active'){cameraEpoch.current++;setReady(false);}
  });
  return()=>listener.remove();
 },[]);
 const showCamera=focused&&active&&permission?.granted;
 const cameraReady=async()=>{
  const epoch=++cameraEpoch.current;
  setCameraError(undefined);
  try{
   const sizes=await camera.current?.getAvailablePictureSizesAsync();
   if(epoch!==cameraEpoch.current)return;
   const selected=choosePictureSize(sizes??[]);
   if(!selected){setCameraError('Камера не предложила подходящий размер снимка. Попробуйте открыть её заново.');return;}
   setSize(selected);setReady(true);
  }catch{if(epoch===cameraEpoch.current)setCameraError('Не удалось подготовить камеру. Попробуйте ещё раз.');}
 };
 const grant=async()=>{
  if(asking)return;setAsking(true);setCameraError(undefined);
  try{await requestPermission();}catch{setCameraError('Не удалось запросить доступ к камере. Попробуйте ещё раз.');}finally{setAsking(false);}
 };
 const {width,height}=useWindowDimensions();
 const side=Math.min(width,Math.max(160,height-290));
 return <View style={styles.content}>
  {!permission&&<LoadingState message="Проверяем доступ к камере…" />}
  {permission&&!permission.granted&&<>
   <Text style={sectionStyles.note}>Разрешите камеру, чтобы сфотографировать место. Снимок не сохраняется в галерею.</Text>
   {permission.canAskAgain?<AppButton title="Разрешить камеру" loading={asking} onPress={()=>void grant()} />:<AppButton title="Открыть настройки камеры" onPress={()=>void Linking.openSettings().catch(()=>setCameraError('Не удалось открыть настройки. Откройте их вручную.'))} />}
  </>}
  {showCamera&&<CameraView key={cameraKey} ref={camera} style={[styles.image,{width:side}]} facing="back" mode="picture" pictureSize={size} onCameraReady={()=>void cameraReady()} onMountError={()=>{setReady(false);setCameraError('Камера недоступна. Закройте другие приложения с камерой и попробуйте снова.');}} />}
  <View style={styles.actions}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{gap: 8}}>
  {!active&&<Text style={sectionStyles.note}>Вернитесь в приложение, чтобы продолжить.</Text>}
  {cameraError&&<ErrorState message={cameraError} onRetry={()=>{setCameraError(undefined);setReady(false);setCameraKey(v=>v+1);}} />}
  {!!notice&&<Text accessibilityRole="alert" style={styles.error}>{notice}</Text>}
  {permission?.granted&&<>
   <Text style={sectionStyles.note}>Фото сохранится на телефоне. Для подтверждения сервер должен получить снимок и координаты в течение 24 часов. Лица останутся видимыми.</Text>
   <AppButton title={saving?'Сохраняем снимок и геопозицию…':'Сделать снимок'} disabled={saving||!ready||!active||!focused} onPress={()=>void capture()} />
   {!!notice&&<AppButton title="Настройки геолокации" variant="secondary" onPress={()=>void Linking.openSettings().catch(()=>{})} />}
  </>}
  <AppButton title="Назад" variant="secondary" disabled={saving} onPress={()=>router.back()} />
  </ScrollView></View>
 </View>;
}
export default function CaptureScreen(){
const sectionStyles = useSectionStyles();

 const {id,walkId}=useLocalSearchParams<{id:string;walkId?:string}>();const {state:session,controller}=useSession();
 const load=useCallback(async(signal:AbortSignal)=>{
  const places=await readSnapshot<Place[]>(null,'places').catch(()=>undefined);
  return (places??initialPlaces(getApiBaseUrl(),bundled))?.find(p=>p.id===Number(id))??api.getPlace(id??'',{signal});
 },[id]);
 const {state,retry,data}=useCachedResource(null,'camera:'+id,load);
 // A focus refresh must not discard a private draft while the same place reloads.
 const place=state.status==='success'?state.data:state.status==='loading'&&data?.id===Number(id)?data:undefined;
 if (Platform.OS !== 'web' && session.status === 'authenticated' && place) return <SafeAreaView edges={['left','right','bottom']} style={{flex: 1}}><PhotoDraft key={`${session.user.id}:${place.id}:${walkId??''}`} placeId={place.id} owner={session.user.id} session={controller} walkId={typeof walkId==='string'&&/^[a-f0-9-]{36}$/i.test(walkId)?walkId:undefined} /></SafeAreaView>;
 return <SectionScreen title={place?place.name:'Фото места'} description="Сфотографируйте место рядом с ним.">
  {state.status==='loading'&&!place&&<LoadingState message="Загружаем место…" />}
  {state.status==='error'&&<ErrorState message={state.message} requestId={state.requestId} onRetry={retry} />}
  {session.status==='loading'&&<LoadingState message="Проверяем сессию…" />}
  {session.status==='error'&&<ErrorState message={session.message} requestId={session.requestId} onRetry={()=>void controller.resume()} />}
  {session.status==='guest'&&<><Text style={sectionStyles.note}>Войдите, чтобы сохранить личное фото места.</Text><AppButton title="Войти или зарегистрироваться" onPress={()=>router.push({pathname:'/auth',params:{placeId:id}})} /></>}
  {Platform.OS==='web'&&<Text style={sectionStyles.note}>Съёмка доступна в Expo Go на телефоне.</Text>}
  {Platform.OS!=='web'&&session.status==='authenticated'&&place&&<PhotoDraft key={`${session.user.id}:${place.id}:${walkId??''}`} placeId={place.id} owner={session.user.id} session={controller} walkId={typeof walkId==='string'&&/^[a-f0-9-]{36}$/i.test(walkId)?walkId:undefined} />}
  {walkId&&<AppButton title="Вернуться к прогулке" onPress={()=>router.navigate('/walks/active')}/>}
 </SectionScreen>;
}
function useStyles() { const { colors } = useTheme(); return StyleSheet.create({content:{flex:1, backgroundColor:colors.background},actions:{flex:1,margin:12,padding:12,borderRadius:12,backgroundColor:colors.surface},image:{aspectRatio:1,alignSelf:'center',maxWidth:'100%',marginTop:8,backgroundColor:'#17231e'},error:{color:colors.error,fontSize:16,lineHeight:24},success:{color:colors.primary,fontSize:22,fontWeight:'700'}}); }
