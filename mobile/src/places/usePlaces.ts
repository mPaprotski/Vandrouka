import {useCallback} from 'react';
import {AppState} from 'react-native';
import {useFocusEffect} from 'expo-router';
import {api} from '../api/client';
import {getApiBaseUrl} from '../config/api';
import {useCachedResource} from '../storage/useCachedResource';
import {initialPlaces,refreshPlaces} from './catalog';
import bundled from './minsk.json';

function load(signal:AbortSignal) {
  return refreshPlaces(signal, timeoutMs=>api.listPlaces('minsk', {}, {signal,timeoutMs}));
}

export function usePlaces(live=false) {
  const resource=useCachedResource(null,'places',load);
  const retry=resource.retry;
  useFocusEffect(useCallback(()=>{
    if(!live)return;
    const controller=new AbortController();
    let version:string|undefined;
    let timer:ReturnType<typeof setTimeout>;
    async function check(){
      const signal=controller.signal;
      if(AppState.currentState==='active'){
        try{
          const next=await api.catalogVersion(signal);
          if(!signal.aborted && version!==undefined && next!==version)retry();
          version=next;
        }catch{/* Keep the offline catalog while disconnected. */}
      }
      if(!signal.aborted)timer=setTimeout(check,10000);
    }
    void check();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[live,retry]));
  const data=resource.data ?? initialPlaces(getApiBaseUrl(),bundled);
  return {...resource,data,offline:resource.state.status==='error' && data!==undefined};
}
