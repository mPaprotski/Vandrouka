import type {LocalPhoto,VisitInput,VisitOutcome} from '../api/client.ts';
export type Candidate={id:number;name:string;distance_m:number;lat:number;lon:number};
export type CaptureAttempt={id:string;status:'draft'|'confirmed'|'cancelled';candidates:Candidate[];photo_id:string|null;photo_ready:boolean;selected_place_id:number|null;outcome?:VisitOutcome;expires_at:string};
export function candidateStage(candidates:readonly Candidate[],expanded=false){
 const near=candidates.filter(c=>c.distance_m<=100);
 return {expanded:expanded||near.length===0,candidates:expanded||near.length===0?[...candidates]:near};
}
export function canExpand(candidates:readonly Candidate[]){return candidates.some(c=>c.distance_m>100&&c.distance_m<=150);}
export type PendingCapture={id:string;location:VisitInput['location'];photo:LocalPhoto;selected?:number};
export type NearbyState={status:'restoring'|'camera'|'capturing'|'sending'|'choosing'|'confirming'|'confirmed'|'empty'|'error';attempt?:CaptureAttempt;expanded?:boolean;message?:string;result?:VisitOutcome;locked?:boolean};
type Dependencies={
 storage:{read():Promise<PendingCapture|null>;write(value:PendingCapture|null):Promise<void>};
 key():string;locate(signal:AbortSignal):Promise<VisitInput['location']>;
 create(id:string,location:VisitInput['location'],signal:AbortSignal):Promise<CaptureAttempt>;
 get(id:string,signal:AbortSignal):Promise<CaptureAttempt>;
 upload(id:string,photo:LocalPhoto,signal:AbortSignal):Promise<CaptureAttempt>;
 confirm(id:string,place:number,signal:AbortSignal):Promise<VisitOutcome>;
 settle?(uri:string,result:VisitOutcome,name:string):Promise<void>;
 cancel(id:string):Promise<void>;removeLocal(uri:string):Promise<void>;
};
export function createNearbyController(d:Dependencies){
 let state:NearbyState={status:'restoring'},pending:PendingCapture|null=null,current:AbortController|undefined,disposed=false,restored=false,restoring=false,resetting=false;
 const listeners=new Set<()=>void>();const publish=(next:NearbyState)=>{if(!disposed){state=next;listeners.forEach(fn=>fn());}};
 const failed=(e:unknown)=>publish({status:'error',attempt:state.attempt,locked:!restored||pending?.selected!==undefined,message:e instanceof Error?e.message:'Не удалось выполнить действие.'});
 async function settle(result:VisitOutcome,attempt:CaptureAttempt){
  if(pending)await d.settle?.(pending.photo.uri,result,attempt.candidates.find(c=>c.id===result.visit.place_id)?.name??'');
  // Keep the durable ID until a successful local write, so lost responses can be recovered.
  await d.storage.write(null);if(pending)void d.removeLocal(pending.photo.uri).catch(()=>{});pending=null;publish({status:'confirmed',result});
 }
 async function send(){
  if(!pending||current||disposed||resetting)return;const abort=new AbortController();current=abort;publish({status:pending.selected!==undefined?'confirming':'sending',locked:pending.selected!==undefined});
  try{
   await d.storage.write(pending);
   let attempt=await d.get(pending.id,abort.signal).catch(async e=>{if((e as {status?:number}).status===404)return d.create(pending!.id,pending!.location,abort.signal);throw e;});
   if(attempt.id!==pending.id)throw Error('Ответ не соответствует попытке. Повторите проверку результата.');
   if(attempt.status==='confirmed'&&attempt.outcome){if(attempt.outcome.visit.photo_id!==attempt.photo_id||(pending.selected!==undefined&&attempt.outcome.visit.place_id!==pending.selected))throw Error('Ответ не соответствует снимку. Повторите проверку результата.');await settle(attempt.outcome,attempt);return;}
   if(attempt.status!=='draft'||Date.parse(attempt.expires_at)<=Date.now()){
    await d.storage.write(null);void d.removeLocal(pending.photo.uri).catch(()=>{});pending=null;publish({status:'empty',message:'Время выбора места истекло. Подойдите ближе и сделайте новый снимок.'});return;
   }
   if(!attempt.photo_ready)attempt=await d.upload(pending.id,pending.photo,abort.signal);
   if(pending.selected!==undefined){const result=await d.confirm(pending.id,pending.selected,abort.signal);if(result.visit.place_id!==pending.selected||result.visit.photo_id!==attempt.photo_id)throw Error('Ответ не соответствует снимку. Проверьте результат ещё раз.');await settle(result,attempt);return;}
   publish({status:attempt.candidates.length?'choosing':'empty',attempt,expanded:candidateStage(attempt.candidates).expanded});
  }catch(e){if(!disposed)failed(e);}finally{if(current===abort)current=undefined;}
 }
 async function restore(){
  if(current||disposed||restoring)return;
  restoring=true;
  try{pending=await d.storage.read();restored=true;if(pending)await send();else publish({status:'camera'});}catch(e){failed(e);}finally{restoring=false;}
 }
 async function capture(take:()=>Promise<LocalPhoto>){
  if(disposed||current||resetting||!restored||state.status!=='camera')return;const abort=new AbortController();current=abort;publish({status:'capturing'});let photo:LocalPhoto|undefined;
  try{
   const location=await d.locate(abort.signal);if(abort.signal.aborted)throw Error('Съёмка прервана.');
   photo=await take();if(abort.signal.aborted||disposed){void d.removeLocal(photo.uri);throw Error('Съёмка прервана.');}
   pending={id:d.key(),location,photo:{uri:photo.uri,width:photo.width,height:photo.height,size:photo.size}};
   await d.storage.write(pending);
  }catch(e){if(pending){failed(e);}else{if(photo)void d.removeLocal(photo.uri).catch(()=>{});if(!disposed)publish({status:'camera',message:e instanceof Error?e.message:'Не удалось сделать снимок.'});}return;}
  finally{if(current===abort)current=undefined;}
  if(abort.signal.aborted){failed(Error('Отправка прервана. Повторите отправку снимка.'));return;}
  await send();
 }
 async function confirm(place:number){
  if(current||resetting||!pending||state.status!=='choosing'||!state.attempt?.candidates.some(c=>c.id===place))return;
  pending={...pending,selected:place};publish({...state,status:'confirming',locked:true});
  try{await d.storage.write(pending);await send();}catch(e){failed(e);}
 }
 function reject(){
  if(state.status!=='choosing'||!state.attempt)return;
  if(!state.expanded&&canExpand(state.attempt.candidates))publish({...state,expanded:true});
  else publish({...state,status:'empty',message:'Подойдите ближе к достопримечательности и сделайте новый снимок.'});
 }
 async function reset(){
  if(disposed||current||resetting||!restored||restoring||pending?.selected!==undefined)return false;
  resetting=true;
  try{if(pending){await d.cancel(pending.id).catch(error=>{if((error as {status?:number}).status!==404)throw error;});await d.storage.write(null);void d.removeLocal(pending.photo.uri).catch(()=>{});pending=null;}publish({status:'camera'});return true;}catch(e){failed(e);return false;}finally{resetting=false;}
 }
 function interrupt(){current?.abort();}
 return {getSnapshot:()=>state,subscribe:(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};},restore,capture,confirm,reject,reset,retry:()=>pending?send():restore(),interrupt,dispose:()=>{disposed=true;interrupt();listeners.clear();}};
}
