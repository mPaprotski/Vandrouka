import {useCallback,useState} from 'react';
import {Image, Text, View} from 'react-native';
import type {ImageStyle,StyleProp} from 'react-native';
import {api} from '../api/client';
import {album, albumScope, exportPhoto} from '../album/device';
import type {SessionController} from '../auth/session';
import {privatePhotoDataUri} from '../history/photo';
import {usePrivateResource} from '../hooks/usePrivateResource';
import {ErrorState,LoadingState} from './ui/ContentState';
import {AppButton} from './ui/AppButton';

export function PrivatePhoto({id,owner,session,style,archiveLabel,onLoad,onError}:{
 id:string;owner:number;session:SessionController;style:StyleProp<ImageStyle>;
 archiveLabel?:string;onLoad?:()=>void;onError?:()=>void;
}){
 const load=useCallback(async(signal:AbortSignal)=>{
  if(album && archiveLabel!==undefined){
   const uri=await album.find(albumScope(owner),id);
   if(uri)return uri;
  }
  const blob=await session.withAccess(token=>api.getPrivatePhoto(id,token,{signal}),owner);
  return privatePhotoDataUri(blob,signal);
 },[id,owner,session,archiveLabel]);
 const {state,retry}=usePrivateResource(load);
 const [failed,setFailed]=useState(false);
 const [saving,setSaving]=useState(false);
 const [notice,setNotice]=useState('');
 if(state.status==='loading'||state.status==='idle')return <LoadingState message="Загружаем личное фото…"/>;
 if(state.status==='error')return <ErrorState message={state.message} requestId={state.requestId} onRetry={retry}/>;
 if(failed)return <ErrorState message="Не удалось показать фото." onRetry={()=>{setFailed(false);retry();}}/>;
 const image=state.data;
 async function save(){
  if(!album||archiveLabel===undefined||saving)return;
  setSaving(true);
  try{
   const uri=await album.importPhoto(albumScope(owner),id,image,archiveLabel);
   await exportPhoto(owner,uri,true);
   setNotice('Фото доступно без интернета и в Pictures/Vandrouka.');
   retry();
  }catch{setNotice('Проверьте свободное место и доступ к галерее. Сохранение можно повторить.');}
  finally{setSaving(false);}
 }
 return <View><Image accessibilityLabel="Фото вашего посещения" source={{uri:image}} style={style} resizeMode="contain" resizeMethod="resize" onLoad={onLoad} onError={()=>{setFailed(true);onError?.();}}/>
  {album&&archiveLabel!==undefined&&image.startsWith('data:')?<AppButton title="Сохранить на телефон" loading={saving} onPress={()=>void save()}/>:null}
  {notice?<Text accessibilityLiveRegion="polite">{notice}</Text>:null}
 </View>;
}
