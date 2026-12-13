import {album, albumScope, exportPhoto} from '../album/device';
import {photoFile} from '../api/photoFile.native';
import {validateLocalPhoto} from './localPhoto';
import * as FileSystem from 'expo-file-system/legacy';
import type { CameraView } from 'expo-camera';

export async function takeLocalPhoto(camera:CameraView){
 const picture=await camera.takePictureAsync({quality:0.8,exif:false,base64:false,skipProcessing:false});
 try{
  const info=await FileSystem.getInfoAsync(picture.uri);
  return {...validateLocalPhoto(picture,info),file:photoFile(picture.uri)};
 }catch(error){await removeLocalPhoto(picture.uri);throw error;}
}
export async function takeVisitPhoto(camera: CameraView, owner: number, label = '') {
 const original = await takeLocalPhoto(camera);
 if (!album) return original;
 const uri = await album.saveCamera(albumScope(owner), original.uri, label);
 await removeLocalPhoto(original.uri).catch(() => {});
 // The durable original is also the upload source. Gallery failures remain retryable offline.
 void exportPhoto(owner, uri, true).catch(() => {});
 return {...original, uri, file: photoFile(uri)};
}

export async function removeLocalPhoto(uri:string){
 // Only camera-generated files inside this project's cache are ever removed.
 if(FileSystem.cacheDirectory&&uri.startsWith(FileSystem.cacheDirectory))await FileSystem.deleteAsync(uri,{idempotent:true});
}
export {locateSharedPhoto as locateForPhoto} from '../location/foreground';
