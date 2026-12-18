import {api,ApiError} from '../api/client';
import {photoFile} from '../api/photoFile.native';
import {linkPhoto} from '../album/archive';
import type {SessionController} from '../auth/session';
import {database,scope} from '../storage/database';
import {cacheWalkDetails} from '../storage/history';
import {syncWalk} from '../walks/diary';
import {delayFor,manualRetry,replay,visitDeadline,expiredVisitMessage,type PendingVisit} from './offline';

type Job={id:string;payload:string;attempts:number;retry:number;error:string|null};
const tails=new Map<number,Promise<void>>();
const events=new Set<()=>void>();
export function observe(listener:()=>void){events.add(listener);return ()=>{events.delete(listener);};}
export function changed(){events.forEach(fn=>fn());}

export async function persistVisit(owner:number,item:PendingVisit){
 const db=await database();
 await db.runAsync('INSERT OR IGNORE INTO sync_queue(scope,id,payload) VALUES(?,?,?)',scope(owner),item.id,JSON.stringify(item));
 changed();
}
export async function jobs(owner:number){
 return (await database()).getAllAsync<Job>('SELECT * FROM sync_queue WHERE scope=? ORDER BY rowid',scope(owner));
}

async function send(owner:number,session:SessionController,manual:boolean){
 const db=await database();
 const key=scope(owner);
 // A single clock check is enough to rule out stale uploads in this batch.
 let clock:Promise<number|undefined>|undefined;
 for(const job of await jobs(owner)){
   // Every trigger observes persisted backoff, including a manual sync.
   if(job.retry>Date.now() || (job.retry<0 && !(manual && job.retry===manualRetry)))continue;
   const item:PendingVisit=JSON.parse(job.payload);
   const live=session.getSnapshot();
   if(live.status!=='authenticated'||live.user.id!==owner)return;
   const deadline=visitDeadline(item);
   let malformed=job.retry===manualRetry ? 0 : item.malformedResponses??0;
   try{
     const result=await replay(item,{
       upload:async()=>{
         // replay() checkpoints the remote ID before confirming. A job without
         // one has never sent a confirmation; a job with one must replay it.
         if(Date.now()>deadline){
           // A failure of the clock endpoint is not a rejection of this visit.
           clock??=api.health().then(value=>value.serverTime).catch(error=>{
             throw new ApiError('network','Не удалось сверить время с сервером. Повторим позже.',{
               code:'clock_unavailable',retryAfterMs:error instanceof ApiError?error.retryAfterMs:undefined,
             });
           });
           const serverTime=await clock;
           if(serverTime!==undefined && serverTime>deadline){
             throw new ApiError('http',expiredVisitMessage,{status:400,code:'offline_visit_expired'});
           }
         }
         const photo={...item.photo,file:photoFile(item.photo.uri)};
         const uploaded=await session.withAccess(token=>api.uploadPhoto(item.place,photo,token,{uploadKey:item.id}),owner);
         return uploaded.id;
       },
       checkpoint:async saved=>{
         // Upload succeeded. Confirmation gets its own retry budget.
         malformed=0;
         delete saved.malformedResponses;
         await db.runAsync('UPDATE sync_queue SET payload=? WHERE scope=? AND id=?',JSON.stringify(saved),key,item.id);
       },
       confirm:async input=>{
         // A stale local walk must not block retrieving an already committed visit.
         if(item.walkId && (!item.remote || Date.now()<=deadline))await syncWalk(owner,session);
         await linkPhoto(owner,item.photo.uri,input.photo_id);
         try{
           return await session.withAccess(token=>api.confirmVisit(item.place,item.id,input,token,{timeoutMs:60000}),owner);
         }catch(error){
           // A walk closed on another device must not cause the visit itself to be lost.
           if(input.walk_id && error instanceof ApiError && error.code==='walk_conflict'){
             const independent={...item,remote:input.photo_id,walkId:undefined};
             await db.runAsync('UPDATE sync_queue SET payload=? WHERE scope=? AND id=?',JSON.stringify(independent),key,item.id);
             return session.withAccess(token=>api.confirmVisit(item.place,item.id,{...input,walk_id:undefined},token,{timeoutMs:60000}),owner);
           }
           throw error;
         }
       },
     });
     if(result.visit.status==='confirmed'){
       await db.runAsync('DELETE FROM sync_queue WHERE scope=? AND id=?',key,item.id);
       if(item.walkId){
         await syncWalk(owner,session).catch(()=>{});
         await cacheWalkDetails(item.walkId,owner,session,new AbortController().signal).catch(()=>{});
       }
     }else{
       const message=result.visit.rejection_code==='stale_location'
         ? 'Геопозиция на момент съёмки старше 24 часов. Фото осталось на телефоне.'
         : result.error?.message??'Посещение отклонено';
       await db.runAsync('UPDATE sync_queue SET retry=-1,error=? WHERE scope=? AND id=?',message,key,item.id);
     }
   }catch(error){
     const current=session.getSnapshot();
     if(current.status!=='authenticated'||current.user.id!==owner)return;
     const delay=delayFor(error,job.attempts);
     const unreadable=error instanceof ApiError && error.kind==='invalid_response' &&
       error.status!==undefined && error.status>=200 && error.status<300;
     malformed=unreadable ? malformed+1 : 0;
     const retry=delay<0 ? -1 : malformed>=3 ? manualRetry : Date.now()+delay;
     const message=error instanceof ApiError && error.code==='offline_visit_expired'
       ? expiredVisitMessage : error instanceof Error?error.message:'Ошибка отправки';
     // Update only the counter in the current payload. A checkpoint may have
     // added a remote photo ID or detached a closed walk since jobs() ran.
     await db.runAsync(
       `UPDATE sync_queue SET attempts=attempts+1,retry=?,error=?,
        payload=json_set(payload,'$.malformedResponses',?) WHERE scope=? AND id=?`,
       retry,message,malformed,key,item.id);
     if(delay>=0 && error instanceof ApiError && error.kind==='network'&&error.code!=='clock_unavailable')break;
   }finally{changed();}
 }
}


// Serialize sends per account. A new shutter press during an older batch gets
// a fresh read of SQLite instead of waiting for the next foreground timer.
export function drainVisits(owner:number,session:SessionController,manual:boolean){
 const prior=tails.get(owner)??Promise.resolve();
 const next=prior.catch(()=>{}).then(()=>send(owner,session,manual));
 tails.set(owner,next);
 return next.finally(()=>{if(tails.get(owner)===next)tails.delete(owner);});
}
