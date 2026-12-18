import {useCallback,useState} from 'react';
import {View} from 'react-native';
import {useFocusEffect} from 'expo-router';
import {useNetInfo} from '@react-native-community/netinfo';
import * as FS from 'expo-file-system/legacy';
import type {SessionController} from '../auth/session';
import {database,scope,readSnapshot} from '../storage/database';
import {jobs,observe,synchronize} from '../sync/engine';
import {manualRetry,pendingVisitNotice,type PendingVisit} from '../sync/offline';
import {AppButton} from './ui/AppButton';
import {Text} from './ui/ThemedText';

export function SyncPanel({owner,session,compact=false}:{owner:number;session:SessionController;compact?:boolean}){
 const net=useNetInfo();
 const [rows,setRows]=useState<Awaited<ReturnType<typeof jobs>>>([]);
 const [now,setNow]=useState(Date.now);
 const [last,setLast]=useState<number>();
 const [count,setCount]=useState(0);
 const [pending,setPending]=useState(0);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const refresh=useCallback(async()=>{
   const db=await database();
   setRows(await jobs(owner));
   setLast(await readSnapshot<number>(owner,'lastSync'));
   const total=await db.getFirstAsync<{n:number}>('SELECT count(*) n FROM photos WHERE scope=?',scope(owner));
   setCount(total?.n??0);
   const routes=await db.getFirstAsync<{n:number}>("SELECT count(*) n FROM snapshots WHERE scope=? AND name LIKE 'saved:%' AND json_extract(data,'$.pending')=1",scope(owner));
   setPending(routes?.n??0);
 },[owner]);
 useFocusEffect(useCallback(()=>{
   const update=()=>{void refresh().catch(()=>setMessage('Не удалось прочитать данные на телефоне.'));};
   setNow(Date.now());
   update();
   const stop=observe(update);
   const timer=setInterval(()=>setNow(Date.now()),60000);
   return ()=>{stop();clearInterval(timer);};
 },[refresh]));
 async function run(clear=false){
   setBusy(true);setMessage('');
   try{
     if(clear){
       const db=await database();
       const thumbs=await db.getAllAsync<{thumbnail:string}>('SELECT thumbnail FROM photos WHERE scope=? AND thumbnail IS NOT NULL',scope(owner));
       for(const row of thumbs)if(FS.cacheDirectory&&row.thumbnail.startsWith(FS.cacheDirectory))await FS.deleteAsync(row.thumbnail,{idempotent:true});
       await db.runAsync('UPDATE photos SET thumbnail=NULL WHERE scope=?',scope(owner));
       await db.runAsync("DELETE FROM snapshots WHERE scope IN (?,?) AND name NOT LIKE 'saved:%' AND name NOT IN ('calculation','lastSync')",scope(owner),scope(null));
       setMessage('Кэш очищен. Оригиналы, сохранённые маршруты и очередь остались на телефоне.');
     }else{
       await synchronize(owner,session,true);
     }
     await refresh();
   }catch(e){setMessage(e instanceof Error?e.message:'Повторите попытку позже.');}
   finally{setBusy(false);}
 }
 if(compact&&!rows.length&&!pending&&!message)return null;
 return <View style={{gap:8}}>
   <Text style={{fontWeight:'700',fontSize:18}}>{compact?'Неподтверждённые записи':'Данные и хранилище'}</Text>
   {(net.isConnected===false||net.isInternetReachable===false)&&<Text>Нет подключения. Изменения остаются на телефоне.</Text>}
   {!compact&&<Text>Снимков на телефоне — {count}</Text>}
   {last!==undefined&&!compact&&<Text>Последнее обновление — {new Date(last).toLocaleString('ru-RU')}</Text>}
   {pending>0&&<Text>Маршрутов в очереди — {pending}</Text>}
   {rows.map(row=>{
     const item:PendingVisit=JSON.parse(row.payload);
     return <View key={row.id} style={{gap:4}}>
       <Text>Место №{item.place} · {new Date(item.captured).toLocaleString('ru-RU')}</Text>
       <Text>{row.retry>=0?pendingVisitNotice(item,now):'Не подтверждено'}{row.error?' · '+row.error:''}</Text>
       {row.retry===manualRetry&&<Text>Не удалось прочитать ответ сервера. Нажмите «Синхронизировать», чтобы повторить отправку.</Text>}
       {row.retry<0&&<AppButton title="Скрыть запись и оставить фото" variant="secondary" onPress={()=>void database().then(db=>db.runAsync('DELETE FROM sync_queue WHERE scope=? AND id=? AND retry<0',scope(owner),row.id)).then(refresh).catch(()=>setMessage('Не удалось обновить очередь.'))}/>}
     </View>;
   })}
   {!!message&&<Text accessibilityRole="alert">{message}</Text>}
   <AppButton loading={busy} title="Синхронизировать" onPress={()=>void run()}/>
   {!compact&&<AppButton title="Очистить кэш и миниатюры" variant="secondary" disabled={busy} onPress={()=>void run(true)}/>}
 </View>;
}
