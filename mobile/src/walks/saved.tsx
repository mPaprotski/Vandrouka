import {useCallback,useState} from 'react';
import {router,useFocusEffect} from 'expo-router';
import * as Crypto from 'expo-crypto';
import {api} from '../api/client';
import type {SessionController} from '../auth/session';
import {useSession} from '../auth/SessionProvider';
import {database,scope,readSnapshot,writeSnapshot} from '../storage/database';
import {AppButton} from '../components/ui/AppButton';
import {Text} from '../components/ui/ThemedText';
import {useWalkPlanner} from './WalkProvider';
import type {SavedRoute} from './api';

async function local(owner:number){
 const rows=await (await database()).getAllAsync<{data:string}>("SELECT data FROM snapshots WHERE scope=? AND name LIKE 'saved:%' ORDER BY updated DESC",scope(owner));
 return rows.map(row=>JSON.parse(row.data) as SavedRoute);
}

const running=new Map<number,Promise<void>>();
export function syncSaved(owner:number,session:SessionController,stamp?:string){
 const prior=running.get(owner);
 if(prior)return prior;
 const work=(async()=>{
   const db=await database();
   for(const route of await local(owner)){
     if(!route.pending)continue;
     const {key,request,variant,timezone}=route;
     await session.withAccess(token=>api.walks.saveRoute({key,request,variant,timezone},token),owner);
     await writeSnapshot(owner,'saved:'+key,{key,request,variant,timezone});
   }
   if(stamp&&await readSnapshot(owner,'routesStamp')===stamp)return;
   let after='';
   for(;;){
     const rows=await session.withAccess(token=>api.walks.savedRoutes(after,token),owner);
     for(const route of rows){
       if(route.key<=after)throw Error('Повторная страница маршрутов.');
       after=route.key;
       await db.runAsync('INSERT OR IGNORE INTO snapshots VALUES(?,?,?,?)',scope(owner),'saved:'+route.key,JSON.stringify(route),Date.now());
     }
     if(rows.length<5){
         if(stamp)await writeSnapshot(owner,'routesStamp',stamp);
         return;
       }
   }
 })().finally(()=>running.delete(owner));
 running.set(owner,work);
 return work;
}
export function SaveRoute({request,variant,timezone}:Omit<SavedRoute,'key'|'pending'>){
 const {state,controller}=useSession();
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 if(state.status!=='authenticated')return null;
 const owner=state.user.id;
 async function save(){
   setBusy(true);
   try{
     const key=await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,JSON.stringify({request,variant,timezone}));
     await writeSnapshot(owner,'saved:'+key,{key,request,variant,timezone,pending:true});
     setMessage('Сохранено на телефоне. Ожидает синхронизации.');
     await syncSaved(owner,controller).then(()=>setMessage('Маршрут сохранён на телефоне и сервере.')).catch(()=>{});
   }catch{setMessage('Не удалось сохранить маршрут на телефоне.');}
   finally{setBusy(false);}
 }
 return <><AppButton title="Сохранить маршрут" variant="secondary" loading={busy} onPress={()=>void save()}/>{!!message&&<Text>{message}</Text>}</>;
}
export function SavedRoutes({owner,session}:{owner:number;session:SessionController}){
 const {setCalculation}=useWalkPlanner();
 const [items,setItems]=useState<SavedRoute[]>([]);
 useFocusEffect(useCallback(()=>{
   let active=true;
   async function load(){
     const cached=await local(owner);
     if(active)setItems(cached);
     await syncSaved(owner,session);
     const updated=await local(owner);
     if(active)setItems(updated);
   }
   void load().catch(()=>{});
   return()=>{active=false;};
 },[owner,session]));
 return <>{items.length>0&&<Text>Сохранённые маршруты</Text>}{items.map(item=>
   <AppButton key={item.key} variant="secondary" title={(item.variant.stops[0]?.name??'Прогулка')+' · '+item.variant.stops.length+' мест'+(item.pending?' · на телефоне':'')} onPress={()=>{
     setCalculation({request:item.request,result:{seed:item.request.seed??42,timezone:item.timezone,variants:[item.variant]}});
     router.push({pathname:'/walks/preview',params:{variantId:item.variant.variant_id}});
   }}/>)}</>;
}
