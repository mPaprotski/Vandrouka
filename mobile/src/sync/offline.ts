import {ApiError} from '../api/errors.ts';
import type {LocalPhoto,VisitInput,VisitOutcome} from '../api/client.ts';
import type {PositionFix} from '../location/locate.ts';
import {visitFixReady} from '../visits/photo.ts';

export type PendingVisit={
  id:string; place:number; photo:Omit<LocalPhoto,'file'>; walkId?:string;
  captured:string; location:VisitInput['location']; remote?:string; malformedResponses?:number;
};
// The server checks both timestamps independently and accepts equality.
export function visitDeadline(item:PendingVisit){
  return Math.min(Date.parse(item.captured),Date.parse(item.location.observed_at))+24*60*60*1000;
}
export const expiredVisitMessage='За 24 часа не удалось подтвердить посещение. Фото осталось на телефоне. Для нового посещения сделайте снимок на месте.';

export function pendingVisitNotice(item:PendingVisit,now:number){
  const deadline=visitDeadline(item);
  if(now>deadline){
    return item.remote
      ? 'Срок мог истечь. Проверим, было ли посещение уже принято сервером.'
      : 'Срок мог истечь. Сверим время с сервером при подключении.';
  }
  return 'Ожидает подтверждения. Подключитесь к сети до '+new Date(deadline).toLocaleString('ru-RU')+'.';
}

export function pendingVisit(id:string,place:number,photo:LocalPhoto,captured:number,fix:PositionFix,walkId?:string):PendingVisit{
  if(!visitFixReady(fix,Math.max(captured,fix.timestamp))||Math.abs(fix.timestamp-captured)>30000)throw Error('Не удалось определить точное положение в момент снимка. Переснимите фото.');
  const {uri,width,height,size}=photo;
  return {id,place,photo:{uri,width,height,size},walkId,captured:new Date(captured).toISOString(),
    location:{lat:fix.latitude,lon:fix.longitude,accuracy_m:fix.accuracy!,observed_at:new Date(fix.timestamp).toISOString()}};
}

export async function replay(item:PendingVisit,ops:{
  upload():Promise<string>; checkpoint(value:PendingVisit):Promise<void>;
  confirm(input:VisitInput):Promise<VisitOutcome>;
}){
  let remote=item.remote;
  if(!remote){
    remote=await ops.upload();
    await ops.checkpoint({...item,remote});
  }
  return ops.confirm({photo_id:remote,captured_at:item.captured,location:item.location,...(item.walkId?{walk_id:item.walkId}:{})});
}
// Separate a recoverable protocol mismatch from a final business rejection (-1).
export const manualRetry = -2;

export function delayFor(error:unknown,attempts:number){
  if(error instanceof ApiError && error.status !== undefined && error.status>=400 && error.status<500 && ![401,408,429].includes(error.status))return -1;
  return Math.max(error instanceof ApiError?error.retryAfterMs??0:0,Math.min(300000,5000*2**Math.min(6,attempts)));
}
