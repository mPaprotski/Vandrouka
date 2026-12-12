import {useEffect} from 'react';
import {AppState} from 'react-native';
import {foregroundLocation} from './foreground';
export function LocationTracking(){
 useEffect(()=>{
  if(AppState.currentState==='active')void foregroundLocation.start();
  const listener=AppState.addEventListener('change',next=>{if(next==='active')void foregroundLocation.start();else foregroundLocation.stop();});
  return()=>{listener.remove();foregroundLocation.stop();};
 },[]);
 return null;
}
