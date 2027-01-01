import { getDocumentAsync } from 'expo-document-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Linking } from 'react-native';

import { api, problem } from './api';
import { API_URL } from './config';
import { keep } from './queries';
import { toast } from './store';
import type { TaskDetail } from './types';

/** File chosen on the phone. */
export interface Chosen { uri: string; name: string; size: number; photo: boolean }

const MAX_MB = 10; // the server has the same limit
export const sizeText = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1000)} KB`);
const wrong = (title: string, body?: string) => toast({ title, body, tone: 'bad' });

/** Ask for files, or take a photo. Returns an empty list when it was cancelled. */
export async function choose(camera: boolean): Promise<Chosen[]> {
  try {
    if (!camera) {
      const picked = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
      return (picked.assets ?? []).map((f) => ({ uri: f.uri, name: f.name, size: f.size ?? 0, photo: /^image\/(jpeg|png|webp)$/.test(f.mimeType ?? '') }));
    }
    if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      wrong('Allow the camera for this app in the settings of your phone.');
      return [];
    }
    const photo = (await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })).assets?.[0];
    return photo ? [{ uri: photo.uri, name: `Photo ${new Date().toLocaleString('sv').slice(0, 16).replace(':', '.')}.jpg`, size: photo.fileSize ?? 0, photo: true }] : [];
  } catch {
    wrong(camera ? 'The camera did not open. Try again.' : 'The files could not be opened. Try again.');
    return [];
  }
}

/** Photos are saved as JPEG, at most 2000 pixels wide or high. */
async function smaller(uri: string) {
  let image = await ImageManipulator.manipulate(uri).renderAsync();
  if (Math.max(image.width, image.height) > 2000) image = await ImageManipulator.manipulate(image).resize(image.width > image.height ? { width: 2000 } : { height: 2000 }).renderAsync();
  return (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 })).uri;
}

/** Upload a file to a task. Returns whether it worked. */
export async function addFile(task: number, file: Chosen) {
  let { uri, name } = file;
  try {
    if (file.photo && (!file.size || file.size > 1e6)) {
      const small = await smaller(uri).catch(() => '');
      if (small) [uri, name] = [small, name.replace(/\.\w+$/, '') + '.jpg'];
    }
    const raw = await (await fetch(uri)).blob();
    if (raw.size > MAX_MB * 1e6) {
      wrong(`${name} is too large`, `A file can have ${MAX_MB} MB at most.`);
      return false;
    }
    keep(await api<TaskDetail>(`/api/tasks/${task}/files/?name=${encodeURIComponent(name.slice(-150))}`, { method: 'POST', raw }));
    return true;
  } catch (e) {
    wrong(`${name} was not added`, problem(e));
    return false;
  }
}

/** Link of a file. It works for two hours without signing in. */
export const fileLink = async (task: number, file: number) => API_URL + (await api<{ path: string }>(`/api/tasks/${task}/files/${file}/`)).path;
export const openFile = (task: number, file: number) => void fileLink(task, file).then((url) => Linking.openURL(url)).catch((e) => wrong('This file did not open', problem(e)));
