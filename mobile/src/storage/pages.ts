export async function allPages<T extends {id:number|string}>(load:(cursor?:string)=>Promise<{items:T[];next:string|null}>,signal:AbortSignal){
  const seen=new Set<string>(),items=new Map<T['id'],T>();
  let cursor:string|undefined;
  while(!signal.aborted){
    const page=await load(cursor);
    if(signal.aborted)break;
    for(const item of page.items)items.set(item.id,item);
    if(page.next===null)return [...items.values()];
    if(seen.has(page.next))throw Error('Сервер повторил страницу истории.');
    seen.add(page.next);
    cursor=page.next;
  }
  throw Error('Загрузка отменена.');
}
