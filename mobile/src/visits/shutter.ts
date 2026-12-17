import type {LocalPhoto} from '../api/client.ts';
import type {PositionFix} from '../location/locate.ts';
import {visitFixReady} from './photo.ts';
import {pendingVisit,type PendingVisit} from '../sync/offline.ts';

type Capture = {
  key:string; place:number; captured:number; fix?:PositionFix;
  take():Promise<LocalPhoto>;
  locate(signal:AbortSignal):Promise<PositionFix>;
  archive(uri:string):Promise<string>;
  walk():Promise<string|undefined>;
  removeTemp(uri:string):Promise<void>;
  save(item:PendingVisit):Promise<void>;
  valid():boolean;
};

// The shutter time and fix are immutable, even if the device reconnects hours later.
export async function saveCapture(input:Capture, controller:AbortController) {
  const {signal}=controller;
  const {captured,fix}=input;
  if(signal.aborted || !input.valid())throw Error('Съёмка отменена.');
  const location=fix && visitFixReady(fix,captured) && Math.abs(fix.timestamp-captured)<=3000
    ? Promise.resolve(fix) : input.locate(signal);
  const photo=Promise.resolve().then(input.take).catch(()=>{
    controller.abort();
    throw Error('Не удалось сделать снимок. Попробуйте ещё раз.');
  });
  const [shot,position]=await Promise.allSettled([photo,location]);
  if(shot.status==='rejected')throw shot.reason;
  const original=shot.value;
  try {
    if(position.status==='rejected')throw position.reason;
    if(signal.aborted || !input.valid())throw Error('Съёмка отменена.');
    const item=pendingVisit(input.key,input.place,original,captured,position.value,await input.walk());
    if(signal.aborted || !input.valid())throw Error('Съёмка отменена.');
    // Once persistence starts, finish queuing even when the screen closes.
    item.photo.uri=await input.archive(original.uri);
    await input.save(item);
  } finally {
    await input.removeTemp(original.uri).catch(()=>{});
  }
}
