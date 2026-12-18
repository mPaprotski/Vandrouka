import {AppState} from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import {useEffect,useState} from 'react';
import {api,ApiError} from '../api/client';
import {photoUri,removePhoto} from '../album/archive';
import {useSession} from '../auth/SessionProvider';
import type {SessionController} from '../auth/session';
import {database,readSnapshot,scope,writeSnapshot} from '../storage/database';
import {cacheWalkDetails,visitHistory,walkHistory} from '../storage/history';
import {syncSaved} from '../walks/saved';
import {type PendingVisit} from './offline';

import {changed,drainVisits,jobs,observe,persistVisit} from './sender';
import {registerVisitRetries} from './background';
export {jobs,observe} from './sender';
const active=new Map<number,Promise<void>>();

export async function queueVisit(owner:number,item:PendingVisit,session:SessionController){
 await persistVisit(owner,item);
 // Never wait on the network from the camera, including a running history pull.
 void drainVisits(owner,session,false).then(async()=>{
   await active.get(owner)?.catch(()=>{});
   const state=session.getSnapshot();
   if(state.status==='authenticated'&&state.user.id===owner&&AppState.currentState==='active'){
     await synchronize(owner,session,false);
   }
 }).catch(()=>{});
}

type Manifest=Awaited<ReturnType<typeof api.syncManifest>>;
async function pull(owner:number,session:SessionController,signal:AbortSignal,manifest?:Manifest){
 const old=await readSnapshot<Manifest>(owner,'manifest');
 const previous=await readSnapshot<Awaited<ReturnType<typeof visitHistory>>>(owner,'visits');
 const visits=manifest&&old?.visits===manifest.visits&&previous?previous:await visitHistory(owner,session,signal);
 const photos=new Set(visits.flatMap(v=>v.photo_id?[v.photo_id]:[]));
 const archived=await readSnapshot<string[]>(owner,'syncedPhotos');
 for(const id of archived??[])if(!photos.has(id))await removePhoto(owner,id);
 for(const visit of previous??[]){
   if(visit.photo_id&&!photos.has(visit.photo_id))await removePhoto(owner,visit.photo_id);
 }
 if(signal.aborted)return;
 await writeSnapshot(owner,'syncedPhotos',[...photos]);
 await writeSnapshot(owner,'visits',visits);
 const walks=await walkHistory(owner,session,signal);
 await writeSnapshot(owner,'walks',walks);
 for(const walk of walks){
   if(signal.aborted)return;
   if(!manifest?.walks[walk.id]||old?.walks[walk.id]!==manifest.walks[walk.id]||!await readSnapshot(owner,'walk:'+walk.id))await cacheWalkDetails(walk.id,owner,session,signal);
 }
 for(const id of photos){
   if(signal.aborted)return;
   await photoUri(owner,id,signal,()=>session.withAccess(token=>api.getPrivatePhoto(id,token,{signal,timeoutMs:60000}),owner));
 }
 if(!signal.aborted)await writeSnapshot(owner,'manifest',manifest??null);
}
export function synchronize(owner:number,session:SessionController,manual=false):Promise<void>{
 const prior=active.get(owner);
 // A manual retry must not disappear behind an automatic history refresh.
 if(prior && manual)return prior.catch(()=>{}).then(()=>{
   const state=session.getSnapshot();
   if(state.status==='authenticated' && state.user.id===owner)return synchronize(owner,session,true);
 });
 if(prior)return prior;
 const abort=new AbortController();
 const unsubscribe=session.subscribe(()=>{
   const state=session.getSnapshot();
   if(state.status!=='authenticated'||state.user.id!==owner)abort.abort();
 });
 const work=(async()=>{
   await drainVisits(owner,session,manual);
   if(abort.signal.aborted)return;
   const manifest=await session.withAccess(token=>api.syncManifest(token,abort.signal),owner).catch(error=>{
     if(error instanceof ApiError&&error.status===404)return undefined;
     throw error;
   });
   const outcomes=await Promise.allSettled([syncSaved(owner,session,manifest?.routes),pull(owner,session,abort.signal,manifest)]);
   const failed=outcomes.find(r=>r.status==='rejected');
   if(failed)throw failed.reason;
   if(!abort.signal.aborted)await writeSnapshot(owner,'lastSync',Date.now());
 })().finally(()=>{unsubscribe();active.delete(owner);changed();});
 active.set(owner,work);
 return work;
}
export function OfflineSync(){
 const {state,controller}=useSession();
 const owner=state.status==='authenticated'?state.user.id:null;
 useEffect(()=>{
   if(owner===null)return;
   void registerVisitRetries().catch(()=>{});
   let online=false,stopped=false;
   const run=()=>{
     if(!online||stopped||AppState.currentState!=='active')return;
     void synchronize(owner,controller).catch(()=>{});
   };
   const unsubscribe=NetInfo.addEventListener(net=>{
     const prior=online;
     online=!!net.isConnected&&net.isInternetReachable!==false;
     if(!prior&&online){void controller.resume();run();}
   });
   const listener=AppState.addEventListener('change',value=>{if(value==='active')run();});
   const timer=setInterval(async()=>{
     if(!online||AppState.currentState!=='active'||active.has(owner))return;
     const due=(await jobs(owner).catch(()=>[])).some(j=>j.retry>=0&&j.retry<=Date.now());
     const saved=await database().then(db=>db.getFirstAsync("SELECT 1 FROM snapshots WHERE scope=? AND name LIKE 'saved:%' AND json_extract(data,'$.pending')=1 LIMIT 1",scope(owner))).catch(()=>null);
     if(due||saved)run();
   },15000);
   return()=>{stopped=true;clearInterval(timer);listener.remove();unsubscribe();};
 },[controller,owner]);
 return null;
}

export function usePendingPlaces(owner:number|null){
 const [pending,setPending]=useState<{owner:number;ids:Set<number>}>();
 useEffect(()=>{
   if(owner===null)return;
   let alive=true;
   const refresh=()=>void jobs(owner).then(rows=>{
     if(alive)setPending({owner,ids:new Set(rows.filter(r=>r.retry>=0).map(r=>(JSON.parse(r.payload) as PendingVisit).place))});
   }).catch(()=>{});
   const stop=observe(refresh);
   refresh();
   return()=>{alive=false;stop();};
 },[owner]);
 return pending?.owner===owner?pending.ids:empty;
}
const empty=new Set<number>();
