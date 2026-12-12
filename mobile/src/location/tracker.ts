import { readFix, LocationError, type LocationProvider, type PositionFix } from './locate.ts';
export type TrackingState={status:'idle'|'loading'}|{status:'success';fix:PositionFix}|{status:'error';message:string;blocked:boolean};
/** One watcher for the whole foreground app. Late subscriptions are removed after cancellation. */
export function createLocationTracker(provider:LocationProvider){
 let state:TrackingState={status:'idle'},epoch=0,subscription:{remove():void}|undefined;
 let flight:Promise<void>|undefined,wantsPermission=false;
 const listeners=new Set<()=>void>();
 const publish=(next:TrackingState)=>{state=next;listeners.forEach(fn=>fn());};
 const stop=()=>{epoch++;flight=undefined;subscription?.remove();subscription=undefined;publish({status:'idle'});};
 function start(request=false):Promise<void>{
  if(subscription)return Promise.resolve();
  wantsPermission=flight?wantsPermission||request:request;
  if(flight)return flight;
  const version=++epoch;publish({status:'loading'});
  const work=(async()=>{
   try{
    if(!await provider.hasServicesEnabledAsync())throw new LocationError('disabled','Геолокация выключена. Включите её в настройках телефона.');
    if(version!==epoch)return;
    let permission=await provider.getForegroundPermissionsAsync();
    if(version!==epoch)return;
    if(!permission.granted&&wantsPermission&&permission.canAskAgain)permission=await provider.requestForegroundPermissionsAsync();
    if(version!==epoch)return;
    if(!permission.granted)throw new LocationError(permission.canAskAgain?'denied':'blocked','Разрешите геолокацию, чтобы видеть своё положение и фотографировать места.');
    const next=await provider.watch(position=>{if(version!==epoch)return;const fix=readFix(position);if(fix)publish({status:'success',fix});},()=>{
     if(version!==epoch)return;
     // Invalidating the epoch also removes a subscription returned after this error.
     epoch++;subscription?.remove();subscription=undefined;
     publish({status:'error',blocked:false,message:'Не удалось определить положение. Повторите попытку.'});
    });
    if(version!==epoch)next.remove();else subscription=next;
   }catch(error){if(version===epoch)publish({status:'error',blocked:error instanceof LocationError&&error.code==='blocked',message:error instanceof Error?error.message:'Не удалось определить положение.'});}
  })();
  flight=work;
  void work.finally(()=>{if(flight===work)flight=undefined;});
  return work;
 }
 return {getSnapshot:()=>state,subscribe:(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};},start,stop};
}
