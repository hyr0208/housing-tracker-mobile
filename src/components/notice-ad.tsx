import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { NativeAd, NativeAdView, NativeAsset, NativeAssetType } from 'react-native-google-mobile-ads';
import { ensureAdsReady, NOTICE_NATIVE_AD_UNIT_ID } from '@/services/ads';

// 공고 목록 사이에 들어가는 광고 카드. 공고 카드와 같은 모양으로 두되 '광고' 표시를 분명히 한다.
// 광고를 못 받으면 아무것도 그리지 않는다.
export function NoticeAd() {
  const [ad, setAd] = useState<NativeAd | null>(null);

  useEffect(() => {
    let alive = true;
    let loaded: NativeAd | null = null;
    ensureAdsReady()
      .then(() => NativeAd.createForAdRequest(NOTICE_NATIVE_AD_UNIT_ID, { keywords: ['임대주택', '부동산', '이사', '대출'] }))
      .then((next) => {
        loaded = next;
        if (alive) setAd(next); else next.destroy();
      })
      .catch(() => {});
    return () => {
      alive = false;
      loaded?.destroy();
    };
  }, []);

  if (!ad) return null;

  return (
    <NativeAdView nativeAd={ad} style={styles.card}>
      <View style={styles.row}>
        {ad.icon && (
          <NativeAsset assetType={NativeAssetType.ICON}>
            <Image source={{ uri: ad.icon.url }} style={styles.icon} />
          </NativeAsset>
        )}
        <View style={styles.texts}>
          <View style={styles.tags}>
            <Text style={styles.adTag}>광고</Text>
            {ad.advertiser && (
              <NativeAsset assetType={NativeAssetType.ADVERTISER}>
                <Text style={styles.advertiser} numberOfLines={1}>{ad.advertiser}</Text>
              </NativeAsset>
            )}
          </View>
          <NativeAsset assetType={NativeAssetType.HEADLINE}>
            <Text style={styles.headline} numberOfLines={2}>{ad.headline}</Text>
          </NativeAsset>
        </View>
      </View>
      {!!ad.body && (
        <NativeAsset assetType={NativeAssetType.BODY}>
          <Text style={styles.body} numberOfLines={2}>{ad.body}</Text>
        </NativeAsset>
      )}
      {!!ad.callToAction && (
        <NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
          <Text style={styles.cta}>{ad.callToAction}</Text>
        </NativeAsset>
      )}
    </NativeAdView>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderColor: '#e4ece7', borderWidth: 1, borderRadius: 14, padding: 14, marginTop: 9 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 40, height: 40, borderRadius: 9, backgroundColor: '#eef4f0' },
  texts: { flex: 1 },
  tags: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  adTag: { color: '#8a6d1f', backgroundColor: '#f7efd6', overflow: 'hidden', borderRadius: 5, paddingHorizontal: 6, paddingVertical: 3, fontSize: 12, fontWeight: '800' },
  advertiser: { color: '#9aa9a1', fontSize: 12, fontWeight: '700', flexShrink: 1 },
  headline: { color: '#243b34', fontSize: 15, fontWeight: '800', marginTop: 6, lineHeight: 21 },
  body: { color: '#8c9c94', fontSize: 13, marginTop: 8, lineHeight: 19 },
  cta: { alignSelf: 'flex-start', marginTop: 10, borderRadius: 7, overflow: 'hidden', backgroundColor: '#327e67', color: '#fff', fontSize: 12, fontWeight: '800', paddingHorizontal: 11, paddingVertical: 7 },
});
