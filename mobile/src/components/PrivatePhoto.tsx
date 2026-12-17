import {useCallback,useState} from 'react';
import {Image} from 'react-native';
import type {ImageStyle,StyleProp} from 'react-native';
import {api} from '../api/client';
import type {SessionController} from '../auth/session';
import {photoUri} from '../album/archive';
import {usePrivateResource} from '../hooks/usePrivateResource';
import {ErrorState,LoadingState} from './ui/ContentState';

export function PrivatePhoto({id,owner,session,style,onLoad,onError,background=false}:{id:string;owner:number;session:SessionController;style:StyleProp<ImageStyle>;onLoad?:()=>void;onError?:()=>void;background?:boolean}){
 const load=useCallback(async(signal:AbortSignal)=>photoUri(owner,id,signal,()=>session.withAccess(token=>api.getPrivatePhoto(id,token,{signal,timeoutMs:60000}),owner),background),[id,owner,session,background]);
 const {state,retry}=usePrivateResource(load);
 const [failed,setFailed]=useState(false);
 if(background && state.status !== 'success')return null;
 if(background && failed)return null;
 if(state.status==='loading'||state.status==='idle')return <LoadingState message="Загружаем личное фото…"/>;
 if(state.status==='error')return <ErrorState message={state.message} requestId={state.requestId} onRetry={retry}/>;
 if(failed)return <ErrorState message="Не удалось показать фото." onRetry={()=>{setFailed(false);retry();}}/>;
 return <Image accessibilityLabel="Фото вашего посещения" source={{uri:state.data}} style={style} resizeMode={background?"cover":"contain"} resizeMethod="resize" onLoad={onLoad} onError={()=>{setFailed(true);onError?.();}}/>;
}
