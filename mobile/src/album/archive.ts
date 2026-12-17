import * as FS from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import {manipulateAsync,SaveFormat} from 'expo-image-manipulator';
import {album,albumScope} from './device';
import {database,scope} from '../storage/database';
import {privatePhotoDataUri} from '../history/photo';

async function folder(owner:number){
 if(!FS.documentDirectory) throw Error('Хранилище недоступно.');
 const hash=await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,scope(owner));
 const dir=FS.documentDirectory+'visits-'+hash+'/';
 await FS.makeDirectoryAsync(dir,{intermediates:true});
 return dir;
}
async function index(owner:number,uri:string,id:string|null){
 const db=await database();
 await db.runAsync('INSERT OR IGNORE INTO photos(scope,local,remote,created) VALUES(?,?,?,?)',scope(owner),uri,id,Date.now());
}
export async function archive(owner:number,uri:string,label:string){
 const local=album?await album.saveCamera(albumScope(owner),uri,label):await folder(owner)+Crypto.randomUUID()+'.jpg';
 if(!album)await FS.copyAsync({from:uri,to:local});
 await index(owner,local,null);
 return local;
}
export async function linkPhoto(owner:number,uri:string,id:string){
 await album?.link(albumScope(owner),uri,id,'');
 await (await database()).runAsync('UPDATE photos SET remote=? WHERE scope=? AND local=?',id,scope(owner),uri);
}
export async function photoUri(owner:number,id:string,signal:AbortSignal,download:()=>Promise<Blob>,small=false){
 const db=await database();
 const row=await db.getFirstAsync<{local:string;thumbnail:string|null}>('SELECT local,thumbnail FROM photos WHERE scope=? AND remote=?',scope(owner),id);
 if(small && row?.thumbnail && (await FS.getInfoAsync(row.thumbnail)).exists)return row.thumbnail;
 let uri=row?.local ?? await album?.find(albumScope(owner),id);
 if(!uri || !(await FS.getInfoAsync(uri)).exists){
   const data=await privatePhotoDataUri(await download(),signal);
   if(signal.aborted)throw Error('Запрос отменён.');
   if(album)uri=await album.importPhoto(albumScope(owner),id,data,'');
   else{
     uri=await folder(owner)+id+(data.startsWith('data:image/png')?'.png':'.jpg');
     await FS.writeAsStringAsync(uri,data.split(',')[1],{encoding:FS.EncodingType.Base64});
   }
   await db.runAsync('DELETE FROM photos WHERE scope=? AND remote=? AND local<>?',scope(owner),id,uri);
 }
 await index(owner,uri,id);
 if(!small)return uri;
 try{
   const preview=await manipulateAsync(uri,[{resize:{width:480}}],{compress:0.76,format:SaveFormat.JPEG});
   await db.runAsync('UPDATE photos SET thumbnail=? WHERE scope=? AND remote=?',preview.uri,scope(owner),id);
   return preview.uri;
 }catch{return uri;}
}
export async function removePhoto(owner:number,id:string){
 const db=await database();
 const row=await db.getFirstAsync<{local:string;thumbnail:string|null}>('SELECT local,thumbnail FROM photos WHERE scope=? AND remote=?',scope(owner),id);
 await album?.removePhoto(albumScope(owner),id);
 if(row?.local.startsWith(await folder(owner)))await FS.deleteAsync(row.local,{idempotent:true});
 if(row?.thumbnail && FS.cacheDirectory && row.thumbnail.startsWith(FS.cacheDirectory))await FS.deleteAsync(row.thumbnail,{idempotent:true});
 await db.runAsync('DELETE FROM photos WHERE scope=? AND remote=?',scope(owner),id);
}
export async function clearAlbum(owner:number){
 await album?.clear(albumScope(owner));
 await FS.deleteAsync(await folder(owner),{idempotent:true});
}
