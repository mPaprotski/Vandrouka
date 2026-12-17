import {useCallback,useState} from 'react';
import {useFocusEffect} from 'expo-router';
import {AppState} from 'react-native';
import {ApiError} from '../api/errors';
import {observeSnapshots,readSnapshot,scope,writeSnapshot} from './database';

type State<T> = {status:'loading'} | {status:'success';data:T;cached:boolean} | {status:'error';message:string;requestId?:string};
export function useCachedResource<T>(owner:number|null,name:string,load:(signal:AbortSignal)=>Promise<T>){
  const key=scope(owner)+name;
  const [record,set]=useState<{key:string;state:State<T>}>();
  const [attempt,bump]=useState(0);
  const retry=useCallback(()=>bump(n=>n+1),[]);
  useFocusEffect(useCallback(()=>{
    let controller:AbortController|undefined;
    async function refresh(){
      controller?.abort();
      controller=new AbortController();
      const {signal}=controller;
      const cached=await readSnapshot<T>(owner,name).catch(()=>undefined);
      if(signal.aborted)return;
      if(cached!==undefined)set({key,state:{status:'success',data:cached,cached:true}});
      try{
        const data=await load(signal);
        if(signal.aborted)return;
        set({key,state:{status:'success',data,cached:false}});
        await writeSnapshot(owner,name,data).catch(()=>{});
      }catch(error){
        if(signal.aborted)return;
        if(cached!==undefined && error instanceof ApiError && (error.kind==='network'||error.kind==='timeout'||error.status===429||(error.status??0)>=500))return;
        set({key,state:{status:'error',message:error instanceof Error?error.message:'Ошибка загрузки',requestId:error instanceof ApiError?error.requestId:undefined}});
      }
    }
    const update=(status:string|null|undefined)=>{if(status==='active')void refresh();else controller?.abort();};
    const unsubscribe=observeSnapshots((origin,resource,value)=>{
      if(origin===scope(owner)&&resource===name&&AppState.currentState==='active')set({key,state:{status:'success',data:value as T,cached:false}});
    });
    update(AppState.currentState);
    const listener=AppState.addEventListener('change',update);
    return()=>{unsubscribe();listener.remove();controller?.abort();};
  // eslint-disable-next-line react-hooks/exhaustive-deps -- retry starts a new request
  },[key,owner,name,load,attempt]));
  const state:State<T>=record?.key===key?record.state:{status:'loading'};
  return {state,retry,data:state.status==='success'?state.data:undefined};
}
