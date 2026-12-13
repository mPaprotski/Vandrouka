import { requireOptionalNativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';
import { getApiBaseUrl } from '../config/api';

export type DevicePhoto = {uri: string; name: string; created: number; exported: boolean};
type Album = {
  saveCamera(scope: string, uri: string, label: string): Promise<string>;
  exportPhoto(scope: string, uri: string): Promise<void>;
  find(scope: string, remote: string): Promise<string | null>;
  link(scope: string, uri: string, remote: string, label: string): Promise<void>;
  importPhoto(scope: string, remote: string, data: string, label: string): Promise<string>;
  list(scope: string): Promise<DevicePhoto[]>;
  removePhoto(scope: string, remote: string): Promise<void>;
  clear(scope: string): Promise<void>;
};
export const album = requireOptionalNativeModule<Album>('VisitAlbum');
export const albumScope = (owner: number) => JSON.stringify([getApiBaseUrl(), owner]);
export async function exportPhoto(owner: number, uri: string, askPermission = false) {
  if (!album) throw Error('Альбом недоступен в этой сборке.');
  if (Platform.OS === 'android' && Number(Platform.Version) < 29) {
    const permission = PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE;
    if (!await PermissionsAndroid.check(permission) &&
        (!askPermission || await PermissionsAndroid.request(permission) !== PermissionsAndroid.RESULTS.GRANTED)) {
      throw Error('Для записи в Pictures/Vandrouka нужен доступ к хранилищу.');
    }
  }
  await album.exportPhoto(albumScope(owner), uri);
}

export async function resumeAlbumExports(owner: number) {
  if (!album) return;
  for (const photo of await album.list(albumScope(owner))) {
    if (!photo.exported) await exportPhoto(owner, photo.uri).catch(() => {});
  }
}
