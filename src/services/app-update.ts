import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import { Platform } from 'react-native';

export type StoreUpdate = {
  version: string;
  url: string;
  notes?: string;
};

const syncServerUrl = (process.env.EXPO_PUBLIC_SYNC_SERVER_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const SEEN_KEY = 'housing-tracker.store-update-seen';

function isOlder(current: string, latest: string) {
  const a = current.split('.').map(Number);
  const b = latest.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff < 0;
  }
  return false;
}

/**
 * 스토어에 설치된 것보다 새 버전이 나왔으면 알려준다. 같은 버전은 한 번만 알린다.
 * 설치본 버전(nativeApplicationVersion)과 비교하므로 OTA 업데이트와는 상관없다.
 */
export async function checkStoreUpdate(): Promise<StoreUpdate | undefined> {
  const current = Application.nativeApplicationVersion;
  if (!current || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return undefined;
  const response = await fetch(`${syncServerUrl}/api/app-version`);
  if (!response.ok) return undefined;
  const latest = (await response.json() as Partial<Record<'ios' | 'android', StoreUpdate>>)[Platform.OS];
  if (!latest?.version || !isOlder(current, latest.version)) return undefined;
  if (await AsyncStorage.getItem(SEEN_KEY) === latest.version) return undefined;
  await AsyncStorage.setItem(SEEN_KEY, latest.version);
  return latest;
}
