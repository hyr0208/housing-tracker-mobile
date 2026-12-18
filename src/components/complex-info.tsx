import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ImageViewer, type ViewerImage } from '@/components/image-viewer';
import type { ComplexInfo } from '@/data/storage';
import { fetchFloorPlans, fetchLhFileUrl } from '@/services/lh-vacancy';

type Props = {
  info?: ComplexInfo;
  isLoading: boolean;
  onLoad: () => void;
  /** 내가 신청한 주택형(예: 26A). 주택형 목록에서 강조하고 맨 위에 둔다. */
  housingType?: string;
};

const normalizeType = (value = '') => value.toLowerCase().replace(/형|\s|\(.*?\)/g, '');

// 내 주택형과 같은 줄인지. '26A'와 '26A(주거급여수급자)', '26'과 '26형'을 같게 본다.
function isMyType(type: string, housingType?: string) {
  const mine = normalizeType(housingType);
  return Boolean(mine) && normalizeType(type).split(',').some((part) => part === mine || part.startsWith(mine));
}

function openMap(address: string) {
  const query = encodeURIComponent(address.replace(/\(.*\)/, '').trim());
  const url = Platform.OS === 'ios' ? `maps://?q=${query}` : `geo:0,0?q=${query}`;
  void Linking.openURL(url).catch(() => Linking.openURL(`https://map.naver.com/p/search/${query}`));
}

// 지난 공고 사이 간격으로 "보통 몇 개월마다 모집하는지" 알려준다.
function averageNoticeGapMonths(info: ComplexInfo) {
  const dates = info.notices.map((notice) => new Date(notice.announcedAt).getTime()).filter((time) => !Number.isNaN(time)).sort((a, b) => b - a);
  if (dates.length < 2) return undefined;
  const gaps = dates.slice(1).map((time, index) => (dates[index] - time) / (30 * 24 * 60 * 60 * 1000));
  return Math.round(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length);
}

// LH 부동산맵에 공개된 단지 기본 정보, 주택형, 지난 모집공고를 보여준다.
export function ComplexInfoPanel({ info, isLoading, onLoad, housingType }: Props) {
  // 단지 이미지 주소는 단지 정보를 열 때 받아 온다(목록에는 번호만 있다).
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [viewer, setViewer] = useState<{ images: ViewerImage[]; index: number; title?: string }>();
  const [loadingPlan, setLoadingPlan] = useState<string>();
  const [planError, setPlanError] = useState<string>();
  const imageKey = (info?.images ?? []).map((image) => image.sn).join(',');

  useEffect(() => {
    if (!imageKey) return;
    let alive = true;
    void Promise.all(imageKey.split(',').map(async (sn) => [sn, await fetchLhFileUrl(sn).catch(() => undefined)] as const)).then((entries) => {
      if (alive) setImageUrls(Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => Boolean(entry[1]))));
    });
    return () => { alive = false; };
  }, [imageKey]);

  // 예전에 받아 둔 단지 정보에는 이미지·평면도 정보가 없어서, 열 때 한 번 새로 받아 온다.
  const needsUpgrade = Boolean(info) && info?.images === undefined;
  useEffect(() => {
    if (needsUpgrade && !isLoading) onLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsUpgrade]);

  const openPlan = async (type: ComplexInfo['types'][number]) => {
    if (!type.planKey) return;
    setLoadingPlan(type.planKey);
    setPlanError(undefined);
    try {
      const plans = await fetchFloorPlans(type.planKey);
      if (plans.length === 0) setPlanError(`${type.type}${/^\d/.test(type.type) ? '형' : ''}은 LH에 등록된 평면도가 없어요.`);
      else setViewer({ images: plans, index: 0, title: `${type.type}${/^\d/.test(type.type) ? '형' : ''} 평면도` });
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : '평면도를 불러오지 못했어요.');
    } finally {
      setLoadingPlan(undefined);
    }
  };

  if (!info) {
    return (
      <View>
        <Text style={styles.description}>LH 부동산맵에서 세대수, 주택형, 지난 모집공고를 가져와요.</Text>
        <Pressable style={styles.loadButton} onPress={onLoad} disabled={isLoading}><Text style={styles.loadText}>{isLoading ? '불러오는 중…' : '단지 정보 불러오기'}</Text></Pressable>
      </View>
    );
  }

  const gap = averageNoticeGapMonths(info);
  const facts = [
    info.households ? ['세대수', `${info.households.toLocaleString()}세대`] : null,
    info.moveInMonth ? ['입주', info.moveInMonth] : null,
    info.heating ? ['난방', info.heating] : null,
  ].filter(Boolean) as [string, string][];

  return (
    <View>
      {info.lhName && <Text style={styles.description}>LH 부동산맵 기준 단지: {info.lhName}</Text>}
      {info.address && <Pressable style={styles.row} onPress={() => openMap(info.address!)}>
        <Text style={styles.rowLabel}>주소</Text>
        <Text style={styles.rowValue}>{info.address}  <Text style={styles.link}>지도 ↗</Text></Text>
      </Pressable>}
      {facts.length > 0 && <View style={styles.facts}>{facts.map(([label, value]) => <View key={label} style={styles.fact}><Text style={styles.factValue}>{value}</Text><Text style={styles.factLabel}>{label}</Text></View>)}</View>}
      {info.phone && <Pressable style={styles.row} onPress={() => void Linking.openURL(`tel:${info.phone}`)}>
        <Text style={styles.rowLabel}>관리사무소</Text>
        <Text style={styles.rowValue}>{info.phone}  <Text style={styles.link}>전화 ↗</Text></Text>
      </Pressable>}

      {(info.images?.length ?? 0) > 0 && <View style={styles.panel}>
        <Text style={styles.panelTitle}>단지 이미지</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.imageStrip}>
          {info.images!.map((image) => {
            const url = imageUrls[image.sn];
            const viewable = info.images!.filter((item) => imageUrls[item.sn]).map((item) => ({ url: imageUrls[item.sn], label: item.label }));
            return <Pressable key={image.sn} style={styles.imageTile} disabled={!url} onPress={() => setViewer({ images: viewable, index: Math.max(0, viewable.findIndex((item) => item.url === url)) })}>
              {url ? <Image source={{ uri: url }} style={styles.imageThumb} contentFit="cover" transition={150} /> : <View style={[styles.imageThumb, styles.imagePlaceholder]}><ActivityIndicator color="#8fb3a3" /></View>}
              <Text style={styles.imageLabel} numberOfLines={1}>{image.label}</Text>
            </Pressable>;
          })}
        </ScrollView>
      </View>}

      {info.types.length > 0 && <View style={styles.panel}>
        <Text style={styles.panelTitle}>주택형</Text>
        {[...info.types].sort((a, b) => Number(isMyType(b.type, housingType)) - Number(isMyType(a.type, housingType))).map((type, index) => {
          const mine = isMyType(type.type, housingType);
          return <Pressable key={`${type.type}-${index}`} style={[styles.typeRow, mine && styles.typeRowMine]} disabled={!type.planKey || Boolean(loadingPlan)} onPress={() => void openPlan(type)}>
            <View style={styles.typeHead}>
              <Text style={styles.typeName}>{type.type}{/^\d/.test(type.type) ? '형' : ''}{mine ? '  · 내 주택형' : ''}</Text>
              <Text style={styles.typeMeta}>{[type.area ? `${type.area}㎡` : null, type.households ? `${type.households}세대` : null, type.latestSupply ? `최근 ${type.latestSupply}세대 모집` : null].filter(Boolean).join(' · ')}</Text>
            </View>
            {type.planKey && (loadingPlan === type.planKey ? <ActivityIndicator size="small" color="#38856d" /> : <Text style={styles.planLink}>평면도 ›</Text>)}
          </Pressable>;
        })}
        {planError && <Text style={styles.planError}>{planError}</Text>}
      </View>}

      {info.notices.length > 0 && <View style={styles.panel}>
        <Text style={styles.panelTitle}>지난 모집공고{gap ? `  ·  평균 약 ${gap}개월 간격` : ''}</Text>
        {info.notices.map((notice) => <Pressable key={`${notice.announcedAt}-${notice.title}`} style={styles.noticeRow} onPress={() => { if (notice.url) void Linking.openURL(notice.url); }}>
          <Text style={styles.noticeTitle} numberOfLines={2}>{notice.title}</Text>
          <Text style={styles.noticeMeta}>{notice.announcedAt.replace(/-/g, '.')} 공고 · {notice.status}{notice.url ? '  ↗' : ''}</Text>
        </Pressable>)}
      </View>}
      <Text style={styles.footnote}>임대보증금과 월 임대료는 모집공고문에서 확인할 수 있어요.</Text>
      {viewer && <ImageViewer images={viewer.images} initialIndex={viewer.index} title={viewer.title} onClose={() => setViewer(undefined)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  description: { color: '#8f9e96', fontSize: 13, lineHeight: 19, marginTop: 4 },
  loadButton: { height: 42, borderRadius: 10, backgroundColor: '#e4f3ec', alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  loadText: { color: '#2f7d64', fontSize: 14, fontWeight: '800' },
  row: { flexDirection: 'row', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#edf1ee' },
  rowLabel: { width: 72, color: '#9aa9a1', fontSize: 13, fontWeight: '700' },
  rowValue: { flex: 1, color: '#30433b', fontSize: 13, lineHeight: 19 },
  link: { color: '#38856d', fontWeight: '800' },
  facts: { flexDirection: 'row', gap: 8, marginTop: 12 },
  fact: { flex: 1, backgroundColor: '#f7faf8', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  factValue: { color: '#285645', fontSize: 14, fontWeight: '800' },
  factLabel: { color: '#9aa9a1', fontSize: 11, marginTop: 3 },
  panel: { marginTop: 14, borderRadius: 12, backgroundColor: '#f7faf8', paddingHorizontal: 14, paddingVertical: 10 },
  panelTitle: { color: '#587368', fontSize: 12, fontWeight: '800', marginBottom: 4 },
  typeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 6, marginHorizontal: -6, borderRadius: 8 },
  typeRowMine: { backgroundColor: '#e2f2ea' },
  typeHead: { flex: 1 },
  typeName: { color: '#30433b', fontSize: 13, fontWeight: '800' },
  typeMeta: { color: '#72a391', fontSize: 12, marginTop: 2 },
  planLink: { color: '#38856d', fontSize: 12, fontWeight: '800' },
  planError: { color: '#a0684f', fontSize: 12, marginTop: 6 },
  imageStrip: { gap: 10, paddingVertical: 4 },
  imageTile: { width: 132 },
  imageThumb: { width: 132, height: 92, borderRadius: 10, backgroundColor: '#e8f0ec' },
  imagePlaceholder: { alignItems: 'center', justifyContent: 'center' },
  imageLabel: { color: '#587368', fontSize: 12, fontWeight: '700', marginTop: 5 },
  noticeRow: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#edf1ee' },
  noticeTitle: { color: '#30433b', fontSize: 13, fontWeight: '700', lineHeight: 19 },
  noticeMeta: { color: '#9aa9a1', fontSize: 11, marginTop: 3 },
  footnote: { color: '#a9b4ae', fontSize: 11, marginTop: 12 },
});
