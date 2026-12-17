import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { getApiBaseUrl } from '../config/api';
import { schema, scopeKey } from './schema';

let opening: Promise<SQLiteDatabase> | undefined;
export function database() {
  return opening ??= openDatabaseAsync('vandrouka-v1.db').then(async db => {
    await db.execAsync(schema);
    return db;
  }).catch(error => { opening = undefined; throw error; });
}
export const scope = (owner:number|null) => scopeKey(getApiBaseUrl(),owner);
export async function readSnapshot<T>(owner:number|null,name:string):Promise<T|undefined> {
  const row = await (await database()).getFirstAsync<{data:string}>(
    'SELECT data FROM snapshots WHERE scope=? AND name=?',scope(owner),name);
  return row ? JSON.parse(row.data) : undefined;
}
const subscribers=new Set<(scope:string,name:string,data:unknown)=>void>();
export function observeSnapshots(listener:(scope:string,name:string,data:unknown)=>void){
  subscribers.add(listener);
  return ()=>{subscribers.delete(listener);};
}
export async function writeSnapshot(owner:number|null,name:string,data:unknown) {
  await (await database()).runAsync('INSERT OR REPLACE INTO snapshots VALUES(?,?,?,?)',
    scope(owner),name,JSON.stringify(data),Date.now());
  subscribers.forEach(fn=>fn(scope(owner),name,data));
}
export async function clearSnapshots(owner:number|null,prefix='') {
  await (await database()).runAsync('DELETE FROM snapshots WHERE scope=? AND substr(name,1,length(?))=?',
    scope(owner),prefix,prefix);
}
export async function clearOwner(owner:number) {
  const db=await database();
  for(const table of ['snapshots','photos','sync_queue']) {
    await db.runAsync('DELETE FROM '+table+' WHERE scope=?',scope(owner));
  }
}
