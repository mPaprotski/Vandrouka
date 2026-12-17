import {useCallback,useMemo} from 'react';
import type {SessionController} from '../auth/session';
import {visitHistory} from '../storage/history';
import {useCachedResource} from '../storage/useCachedResource';
type State={status:'loading'|'unknown'}|{status:'ready';ids:ReadonlySet<number>;photos:ReadonlyMap<number,string>}|{status:'error';message:string};
export function useVisitedPlaces(owner:number|null,session:SessionController){
 const load=useCallback((signal:AbortSignal)=>owner===null?Promise.resolve([]):visitHistory(owner,session,signal),[owner,session]);
 const {state,retry}=useCachedResource(owner,'visits',load);
 const result=useMemo<State>(()=>{
   if(owner===null)return {status:'unknown'};
   if(state.status!=='success')return state;
   const ids=new Set<number>(),photos=new Map<number,string>();
   for(const v of state.data){
     ids.add(v.place_id);
     if(v.photo_id&&!photos.has(v.place_id))photos.set(v.place_id,v.photo_id);
   }
   return {status:'ready',ids,photos};
 },[state,owner]);
 return {state:result,retry};
}
