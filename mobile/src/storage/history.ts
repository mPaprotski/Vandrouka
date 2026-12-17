import {api} from '../api/client';
import type {SessionController} from '../auth/session';
import {writeSnapshot} from './database';
import {allPages} from './pages';

export async function visitHistory(owner:number,session:SessionController,signal:AbortSignal){
  return allPages(async cursor=>{
    const page=await session.withAccess(token=>api.listHistory(token,cursor,{signal}),owner);
    return {items:page.visits,next:page.next_cursor};
  },signal);
}
export async function walkHistory(owner:number,session:SessionController,signal:AbortSignal){
  const walks=await allPages(async cursor=>{
    const page=await session.withAccess(token=>api.walks.list(token,cursor,{signal}),owner);
    return {items:page.walks,next:page.next_cursor};
  },signal);
  return walks;
}
export async function cacheWalkDetails(id:string,owner:number,session:SessionController,signal:AbortSignal){
  const data=await session.withAccess(token=>api.walks.get(id,token,{signal}),owner);
  if(!signal.aborted)await writeSnapshot(owner,'walk:'+id,data);
}
