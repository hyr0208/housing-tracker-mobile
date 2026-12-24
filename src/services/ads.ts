import { Platform } from 'react-native';
import mobileAds, { TestIds } from 'react-native-google-mobile-ads';
import { requestTrackingPermissionsAsync } from 'expo-tracking-transparency';

// 개발 중에는 구글 테스트 광고만 쓴다. 실제 광고를 직접 누르면 계정이 정지될 수 있다.
export const NOTICE_NATIVE_AD_UNIT_ID = __DEV__
  ? TestIds.NATIVE
  : Platform.select({
    ios: 'ca-app-pub-7671297181924418/6609242850',
    default: 'ca-app-pub-7671297181924418/7000638441',
  });

let ready: Promise<void> | null = null;

// 광고를 처음 보여주기 직전에 한 번만 실행한다. iOS는 추적 허용을 먼저 물어본 뒤 광고 SDK를 켠다.
export function ensureAdsReady() {
  ready ??= (async () => {
    if (Platform.OS === 'ios') {
      try {
        await requestTrackingPermissionsAsync();
      } catch {
        // 물어보지 못해도 비맞춤 광고로 계속한다.
      }
    }
    await mobileAds().initialize();
  })();
  return ready;
}
