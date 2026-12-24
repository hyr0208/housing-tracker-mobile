import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { CollapsibleFilters } from '@/components/collapsible-filters';
import { loadAppData, saveAppData, subscribeToAppData, type WatchedComplex } from '@/data/storage';
import { NOTICE_REGIONS } from '@/services/notices';
import { prepareNotifications } from '@/services/notifications';
import { fetchWaitingExplore, REGION_CODES, type ExploreComplex } from '@/services/waiting-explore';
import { syncWatchedComplex, unwatchComplex } from '@/services/watch';

let watchSaveQueue: Promise<void> = Promise.resolve();

// 지켜보는 단지는 화면을 열 때 이 시간보다 오래된 것만 서버에서 다시 받는다. 서버는 한 시간마다 확인한다.
const WATCH_REFRESH_MS = 60 * 60 * 1000;

function waitChangeLabel(item: WatchedComplex) {
  if (typeof item.previousWait !== 'number' || item.previousWait === item.totalWait) return '변동 없음';
  const diff = item.previousWait - item.totalWait;
  return diff > 0 ? `↓ ${diff}명` : `↑ ${-diff}명`;
}

const PAGE_SIZE = 30;

// 지역의 공공임대 단지를 대기인원이 적은 순으로 보여준다. 신청 전에 빨리 될 만한 단지를 비교하는 용도.
export function WaitingExplore() {
  const [region, setRegion] = useState<string>();
  const [complexes, setComplexes] = useState<ExploreComplex[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [supplyType, setSupplyType] = useState<string>();
  const [keyword, setKeyword] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [openId, setOpenId] = useState<string>();
  const [watched, setWatched] = useState<WatchedComplex[]>([]);
  const [watchMessage, setWatchMessage] = useState<string>();

  // 처음에는 공고 알림에서 고른 관심 지역(없으면 서울)부터 보여준다.
  useEffect(() => {
    loadAppData().then((data) => {
      setRegion((current) => current ?? data.noticeAlert?.regions[0] ?? '서울');
      setWatched(data.watchedComplexes ?? []);
      void refreshWatched(data.watchedComplexes ?? [], data.pushToken);
    });
    return subscribeToAppData((data) => setWatched(data.watchedComplexes ?? []));
  }, []);

  // 목록 갱신과 버튼 누름이 동시에 저장하면 나중 것이 앞의 변경을 덮어써서, 저장을 하나씩 차례로 한다.
  const saveWatched = (update: (list: WatchedComplex[]) => WatchedComplex[]) => {
    const run = watchSaveQueue.then(async () => {
      const data = await loadAppData();
      const current = data.watchedComplexes ?? [];
      const next = update(current);
      if (next === current) return;
      setWatched(next);
      await saveAppData({ ...data, watchedComplexes: next });
    });
    watchSaveQueue = run.catch(() => undefined);
    return run;
  };

  const refreshWatched = async (list: WatchedComplex[], pushToken?: string) => {
    const stale = list.filter((item) => !item.checkedAt || Date.now() - new Date(item.checkedAt).getTime() > WATCH_REFRESH_MS);
    if (!pushToken || stale.length === 0) return;
    const results = await Promise.all(stale.map(async (item) => [item.id, await syncWatchedComplex(item, pushToken)] as const));
    const updates = new Map(results.filter(([, result]) => result).map(([id, result]) => [id, result!]));
    if (updates.size === 0) return;
    await saveWatched((current) => current.map((item) => {
      const result = updates.get(item.id);
      if (!result) return item;
      return { ...item, totalWait: result.totalWait, previousWait: result.totalWait === item.totalWait ? item.previousWait : item.totalWait, checkedAt: result.checkedAt };
    }));
  };

  const toggleWatch = async (complex: ExploreComplex) => {
    const data = await loadAppData();
    const existing = (data.watchedComplexes ?? []).find((item) => item.id === complex.id);
    if (existing) {
      await saveWatched((current) => current.filter((item) => item.id !== complex.id));
      setWatchMessage(undefined);
      void unwatchComplex(complex.id, data.pushToken);
      return;
    }
    const item: WatchedComplex = {
      id: complex.id,
      complexName: complex.complexName,
      region: complex.region,
      brtcCode: REGION_CODES[region ?? ''] ?? '',
      supplyType: complex.supplyType,
      district: complex.district,
      totalWait: complex.totalWait,
      checkedAt: new Date().toISOString(),
    };
    await saveWatched((current) => [item, ...current]);
    // 알림을 받으려면 푸시 토큰이 있어야 한다. 처음 지켜볼 때 알림 권한을 물어본다.
    let pushToken = data.pushToken;
    if (!pushToken) {
      pushToken = await prepareNotifications().catch(() => null) ?? undefined;
      if (pushToken) {
        const latest = await loadAppData();
        await saveAppData({ ...latest, pushToken });
      }
    }
    if (!pushToken) {
      setWatchMessage('알림 권한이 꺼져 있어 변동 알림은 못 보내요. 설정에서 알림을 허용하면 받을 수 있어요.');
      return;
    }
    setWatchMessage(`${complex.complexName} 대기인원이나 공가가 바뀌면 알려드릴게요.`);
    void syncWatchedComplex(item, pushToken);
  };

  const unwatch = async (item: WatchedComplex) => {
    const data = await loadAppData();
    await saveWatched((current) => current.filter((entry) => entry.id !== item.id));
    setWatchMessage(undefined);
    void unwatchComplex(item.id, data.pushToken);
  };

  useEffect(() => {
    if (!region) return;
    let active = true;
    setIsLoading(true);
    setErrorMessage(undefined);
    setComplexes([]);
    setSupplyType(undefined);
    setVisibleCount(PAGE_SIZE);
    fetchWaitingExplore(region)
      .then((result) => {
        if (!active) return;
        setComplexes(result);
        // 목록에 지켜보는 단지가 있으면 그 자리에서 대기인원을 맞춰 둔다.
        const byId = new Map(result.map((complex) => [complex.id, complex.totalWait]));
        void saveWatched((current) => current.some((item) => byId.has(item.id) && byId.get(item.id) !== item.totalWait)
          ? current.map((item) => byId.has(item.id) && byId.get(item.id) !== item.totalWait ? { ...item, previousWait: item.totalWait, totalWait: byId.get(item.id)! } : item)
          : current);
      })
      .catch((error: unknown) => { if (active) setErrorMessage(error instanceof Error ? error.message : '대기현황을 불러오지 못했어요.'); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [region]);

  const supplyTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const complex of complexes) counts.set(complex.supplyType, (counts.get(complex.supplyType) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([type]) => type);
  }, [complexes]);

  const filtered = useMemo(() => {
    const query = keyword.replace(/\s/g, '');
    return complexes.filter((complex) =>
      (!supplyType || complex.supplyType === supplyType)
      && (!query || `${complex.complexName}${complex.district}`.replace(/\s/g, '').includes(query)));
  }, [complexes, supplyType, keyword]);

  return (
    <View style={styles.section}>
      <Text style={styles.description}>마이홈에 공개된 단지별 예비입주자 대기인원이에요. 대기인원이 적을수록 빨리 차례가 올 가능성이 커요.</Text>
      {watched.length > 0 && <>
        <Text style={styles.groupLabel}>지켜보는 단지 · {watched.length}</Text>
        {watched.map((item) => <View key={item.id} style={styles.watchCard}>
          <View style={styles.cardBody}>
            <View style={styles.tags}><Text style={styles.tag}>{item.supplyType}</Text><Text style={styles.district}>{item.region} {item.district}</Text></View>
            <Text style={styles.name} numberOfLines={1}>{item.complexName}</Text>
            <Pressable onPress={() => void unwatch(item)} hitSlop={8}><Text style={styles.unwatchText}>그만 보기</Text></Pressable>
          </View>
          <View style={styles.waitBox}><Text style={[styles.waitCount, item.totalWait === 0 && styles.waitZero]}>{item.totalWait === 0 ? '없음' : item.totalWait}</Text><Text style={styles.waitLabel}>{item.totalWait === 0 ? '대기' : '명 대기'}</Text><Text style={[styles.watchChange, waitChangeLabel(item).startsWith('↓') && styles.watchChangeDown]}>{waitChangeLabel(item)}</Text></View>
        </View>)}
      </>}
      {watchMessage && <Text style={styles.watchMessage}>{watchMessage}</Text>}
      <CollapsibleFilters summary={`${region ?? '지역 선택'} · ${supplyType ?? '전체 유형'}`}>
      <Text style={styles.groupLabel}>지역</Text>
      <View style={styles.chips}>
        {NOTICE_REGIONS.map((item) => <Pressable key={item} style={[styles.chip, region === item && styles.chipSelected]} onPress={() => setRegion(item)}><Text style={[styles.chipText, region === item && styles.chipTextSelected]}>{item}</Text></Pressable>)}
      </View>
      {supplyTypes.length > 1 && <>
        <Text style={styles.groupLabel}>공급유형</Text>
        <View style={styles.chips}>
          <Pressable style={[styles.chip, !supplyType && styles.chipSelected]} onPress={() => setSupplyType(undefined)}><Text style={[styles.chipText, !supplyType && styles.chipTextSelected]}>전체</Text></Pressable>
          {supplyTypes.map((item) => <Pressable key={item} style={[styles.chip, supplyType === item && styles.chipSelected]} onPress={() => setSupplyType(item)}><Text style={[styles.chipText, supplyType === item && styles.chipTextSelected]}>{item}</Text></Pressable>)}
        </View>
      </>}
      </CollapsibleFilters>
      {complexes.length > 0 && <TextInput value={keyword} onChangeText={setKeyword} placeholder="단지명이나 시·군·구로 찾기" placeholderTextColor="#a9b4ae" style={styles.search} />}

      {isLoading ? <View style={styles.loading}><ActivityIndicator color="#327e67" /><Text style={styles.loadingText}>{region} 단지를 모으고 있어요. 처음에는 20초쯤 걸릴 수 있어요.</Text></View>
        : errorMessage ? <Text style={styles.empty}>{errorMessage}</Text>
        : <>
          <Text style={styles.groupLabel}>대기인원 적은 순 · {filtered.length}개 단지</Text>
          {filtered.length === 0 ? <Text style={styles.empty}>조건에 맞는 단지가 없어요.</Text> : filtered.slice(0, visibleCount).map((complex) => {
            const isOpen = openId === complex.id;
            const isWatched = watched.some((item) => item.id === complex.id);
            return (
              <Pressable key={complex.id} style={({ pressed }) => [styles.card, pressed && styles.cardPressed]} onPress={() => setOpenId(isOpen ? undefined : complex.id)}>
                <View style={styles.cardTop}>
                  <View style={styles.cardBody}>
                    <View style={styles.tags}><Text style={styles.tag}>{complex.supplyType}</Text><Text style={styles.district}>{complex.district}</Text>{isWatched && <Text style={styles.watchingTag}>지켜보는 중</Text>}</View>
                    <Text style={styles.name} numberOfLines={isOpen ? undefined : 1}>{complex.complexName}</Text>
                  </View>
                  <View style={styles.waitBox}><Text style={[styles.waitCount, complex.totalWait === 0 && styles.waitZero]}>{complex.totalWait === 0 ? '없음' : complex.totalWait}</Text><Text style={styles.waitLabel}>{complex.totalWait === 0 ? '대기' : '명 대기'}</Text></View>
                </View>
                {isOpen && <View style={styles.detail}>
                  {complex.types.map((type, index) => <View key={`${type.label}-${index}`} style={styles.typeRow}><Text style={styles.typeLabel}>{/^\d+(\.\d+)?$/.test(type.label) ? Number(type.label) : type.label}{/^\d/.test(type.label) ? '형' : ''}</Text><Text style={styles.typeCount}>{type.count}명{type.moveOut !== undefined && <Text style={styles.typeMoveOut}>  · 1년 퇴거 {type.moveOut}</Text>}</Text></View>)}
                  {complex.address && <Text style={styles.address}>{complex.address}</Text>}
                  <Text style={styles.institution}>{complex.institution} · 대기 0명은 예비입주자가 모두 입주했거나 아직 모집 전이라는 뜻이에요.</Text>
                  <Pressable style={[styles.watchButton, isWatched && styles.watchButtonOn]} onPress={() => void toggleWatch(complex)} hitSlop={6}>
                    <Text style={[styles.watchButtonText, isWatched && styles.watchButtonTextOn]}>{isWatched ? '✓ 지켜보는 중 · 누르면 그만 보기' : '＋ 이 단지 지켜보기 · 대기인원이 바뀌면 알림'}</Text>
                  </Pressable>
                </View>}
              </Pressable>
            );
          })}
          {filtered.length > visibleCount && <Pressable style={styles.more} onPress={() => setVisibleCount((count) => count + PAGE_SIZE)}><Text style={styles.moreText}>{Math.min(PAGE_SIZE, filtered.length - visibleCount)}개 더 보기</Text></Pressable>}
        </>}
      <Text style={styles.source}>마이홈포털 입주대기 현황 기준이에요. 실제 순번과 자격은 LH·SH 등 공급기관 공고에서 확인해 주세요.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 16 },
  description: { color: '#8c9c94', fontSize: 13, lineHeight: 19 },
  groupLabel: { color: '#587368', fontSize: 13, fontWeight: '800', marginTop: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  chip: { borderWidth: 1, borderColor: '#dcebe2', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: '#f8fbf8' },
  chipSelected: { backgroundColor: '#d5eee2', borderColor: '#83c4aa' },
  chipText: { color: '#6b8c7d', fontSize: 13, fontWeight: '700' },
  chipTextSelected: { color: '#2f7d64' },
  search: { height: 42, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e4ece7', borderRadius: 10, paddingHorizontal: 12, color: '#52635b', fontSize: 14, marginTop: 14 },
  loading: { alignItems: 'center', gap: 10, paddingVertical: 28 },
  loadingText: { color: '#8f9e96', fontSize: 13 },
  empty: { color: '#9aa9a1', fontSize: 13, marginTop: 10, lineHeight: 19 },
  card: { backgroundColor: '#fff', borderColor: '#e4ece7', borderWidth: 1, borderRadius: 14, padding: 14, marginTop: 9 },
  cardPressed: { opacity: 0.7 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardBody: { flex: 1 },
  tags: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  tag: { color: '#2f7d64', backgroundColor: '#e4f3ec', overflow: 'hidden', borderRadius: 5, paddingHorizontal: 6, paddingVertical: 3, fontSize: 12, fontWeight: '800' },
  district: { color: '#72a391', fontSize: 12, fontWeight: '700' },
  name: { color: '#243b34', fontSize: 15, fontWeight: '800', marginTop: 7 },
  waitBox: { alignItems: 'flex-end', minWidth: 56 },
  waitCount: { color: '#246b57', fontSize: 20, fontWeight: '800', letterSpacing: -0.5 },
  waitZero: { fontSize: 16, color: '#4ba989' },
  waitLabel: { color: '#9aa9a1', fontSize: 11, marginTop: 1 },
  detail: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#edf1ee' },
  typeRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  typeLabel: { color: '#61736a', fontSize: 13, fontWeight: '700' },
  typeCount: { color: '#4b927a', fontSize: 13, fontWeight: '800' },
  typeMoveOut: { color: '#8a948f', fontSize: 11, fontWeight: '600' },
  address: { color: '#8f9e96', fontSize: 12, marginTop: 8 },
  institution: { color: '#a9b4ae', fontSize: 11, marginTop: 6, lineHeight: 17 },
  more: { alignItems: 'center', paddingVertical: 12 },
  moreText: { color: '#38856d', fontSize: 13, fontWeight: '800' },
  source: { color: '#a9b4ae', fontSize: 11, marginTop: 10, lineHeight: 17 },
  watchCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderColor: '#cfe3d9', borderWidth: 1, borderRadius: 14, padding: 14, marginTop: 9 },
  watchChange: { color: '#9aa9a1', fontSize: 11, fontWeight: '800', marginTop: 4 },
  watchChangeDown: { color: '#d06f55' },
  unwatchText: { color: '#9aa9a1', fontSize: 12, fontWeight: '700', marginTop: 6 },
  watchMessage: { color: '#428b72', fontSize: 13, marginTop: 10, lineHeight: 19 },
  watchingTag: { color: '#2f7d64', fontSize: 11, fontWeight: '800' },
  watchButton: { alignSelf: 'flex-start', marginTop: 10, borderRadius: 7, borderWidth: 1, borderColor: '#cfe3d9', paddingHorizontal: 9, paddingVertical: 6 },
  watchButtonOn: { backgroundColor: '#e4f3ec', borderColor: '#e4f3ec' },
  watchButtonText: { color: '#38856d', fontSize: 12, fontWeight: '800' },
  watchButtonTextOn: { color: '#2f7d64' },
});
