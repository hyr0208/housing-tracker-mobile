import fs from 'node:fs';
import { getServiceKey, normalizeName } from './myhome-api.mjs';

// 마이홈포털 공공임대주택 모집공고 조회 (국토교통부_마이홈포털 공공주택 모집공고 조회 서비스)
const NOTICE_API_URL = 'https://apis.data.go.kr/1613000/HWSPR02/rsdtRcritNtcList';
const cacheTtlMs = 30 * 60 * 1000;
let cache = null;

// 광역시도 이름이 바뀌거나 합쳐져도(예: 전남광주통합특별시) 앱의 지역 선택과 맞춰지도록 짧은 이름으로 바꾼다.
const REGION_RULES = [
  ['서울', /서울/], ['부산', /부산/], ['대구', /대구/], ['인천', /인천/], ['광주', /광주/], ['대전', /대전/],
  ['울산', /울산/], ['세종', /세종/], ['경기', /경기/], ['강원', /강원/], ['충북', /충청북|충북/], ['충남', /충청남|충남/],
  ['전북', /전라북|전북/], ['전남', /전라남|전남/], ['경북', /경상북|경북/], ['경남', /경상남|경남/], ['제주', /제주/],
];
// 앱에서 고를 수 있는 공급유형. 나머지(10년임대, 장기전세 등)는 '기타'로 묶는다.
const MAIN_SUPPLY_TYPES = ['국민임대', '영구임대', '행복주택', '통합공공임대', '매입임대', '전세임대'];

export function regionKeysOf(regionName = '') {
  return REGION_RULES.filter(([, pattern]) => pattern.test(regionName)).map(([key]) => key);
}

export function supplyTypeKeyOf(supplyType = '') {
  return MAIN_SUPPLY_TYPES.includes(supplyType) ? supplyType : '기타';
}

// 지역은 하나 이상 골라야 알림을 받는다. 공급유형을 고르지 않으면 모든 유형을 받는다.
export function matchesNoticeAlert(notice, alert) {
  if (!alert?.regions?.length) return false;
  if (!notice.regionKeys.some((key) => alert.regions.includes(key))) return false;
  return !alert.supplyTypes?.length || alert.supplyTypes.includes(notice.supplyTypeKey);
}

function formatDay(value = '') {
  return /^\d{8}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : '';
}

// 같은 공고가 단지·주택형별로 여러 줄로 오므로 공고 ID로 묶는다.
function groupNotices(items) {
  const notices = new Map();
  for (const item of items) {
    const id = String(item.pblancId);
    const existing = notices.get(id);
    if (existing) {
      if (item.signguNm && !existing.districts.includes(item.signguNm)) existing.districts.push(item.signguNm);
      if (item.hsmpNm && !existing.complexes.includes(item.hsmpNm)) existing.complexes.push(item.hsmpNm);
      continue;
    }
    notices.set(id, {
      id,
      title: item.pblancNm,
      status: item.sttusNm,
      institution: item.suplyInsttNm,
      supplyType: item.suplyTyNm,
      supplyTypeKey: supplyTypeKeyOf(item.suplyTyNm),
      houseType: item.houseTyNm,
      region: item.brtcNm,
      regionKeys: regionKeysOf(item.brtcNm),
      districts: item.signguNm ? [item.signguNm] : [],
      complexes: item.hsmpNm ? [item.hsmpNm] : [],
      announcedAt: formatDay(item.rcritPblancDe),
      applyBegin: formatDay(item.beginDe),
      applyEnd: formatDay(item.endDe),
      url: item.mobileUrl || item.url || item.pcUrl,
    });
  }
  return [...notices.values()].sort((a, b) => b.announcedAt.localeCompare(a.announcedAt));
}

export async function fetchNotices({ force = false } = {}) {
  if (!force && cache && cache.expiresAt > Date.now()) return cache.notices;
  const items = [];
  for (let pageNo = 1; pageNo <= 10; pageNo += 1) {
    const url = new URL(NOTICE_API_URL);
    url.searchParams.set('serviceKey', getServiceKey());
    url.searchParams.set('pageNo', String(pageNo));
    url.searchParams.set('numOfRows', '500');
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`모집공고 API 응답 오류 (${response.status})`);
    const body = (await response.json())?.response?.body;
    if (!body) throw new Error('모집공고 API 응답을 해석하지 못했어요.');
    const page = Array.isArray(body.item) ? body.item : body.item ? [body.item] : [];
    items.push(...page);
    if (items.length >= Number(body.totalCount || 0) || page.length === 0) break;
  }
  const notices = groupNotices(items);
  cache = { notices, expiresAt: Date.now() + cacheTtlMs };
  rememberNotices(notices);
  return notices;
}

// 모집공고 API는 접수 중인 공고만 돌려줘서, 접수가 끝나고 예비입주자 발표 전인 공고는 사라진다.
// 신청 등록 때 그런 공고도 찾을 수 있게 본 공고를 반년 동안 파일에 남겨 둔다.
const archiveKeepMs = 180 * 24 * 60 * 60 * 1000;
let archivePath = '';
let archive = new Map();

export function useNoticeArchiveFile(filePath) {
  archivePath = filePath;
  try {
    archive = new Map(JSON.parse(fs.readFileSync(filePath, 'utf8')).map((notice) => [notice.id, notice]));
  } catch {
    // 처음 실행이면 비어 있는 채로 시작한다.
  }
}

function rememberNotices(notices) {
  for (const notice of notices) archive.set(notice.id, notice);
  const cutoff = new Date(Date.now() - archiveKeepMs).toISOString().slice(0, 10);
  for (const [id, notice] of archive) if ((notice.applyEnd || notice.announcedAt) < cutoff) archive.delete(id);
  if (archivePath) fs.promises.writeFile(archivePath, JSON.stringify([...archive.values()])).catch(() => undefined);
}

/**
 * 최근 접수가 끝난 공고(기본 30일 이내). 모집공고 API에는 접수 중인 공고만 오므로, 보관해 둔 공고에서 꺼낸다.
 * 앱의 '마감 숨기기'를 끄면 발표를 기다리는 공고를 다시 찾아볼 수 있다.
 */
export function recentClosedNotices(activeIds = new Set(), days = 30) {
  const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const since = new Date(Date.now() + 9 * 60 * 60 * 1000 - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return [...archive.values()]
    .filter((notice) => !activeIds.has(notice.id) && notice.applyEnd && notice.applyEnd < today && notice.applyEnd >= since)
    .sort((a, b) => b.applyEnd.localeCompare(a.applyEnd));
}

/** 신청 등록 검색용. 지역(regionKey)의 공고 중 단지명·공고명·시군구에 검색어가 들어간 것을 단지별로 돌려준다. */
export function searchNotices(keyword, regionKey) {
  const normalizedKeyword = normalizeName(keyword);
  if (!normalizedKeyword) return [];
  const results = [];
  for (const notice of archive.values()) {
    if (regionKey && !notice.regionKeys.includes(regionKey)) continue;
    const searchable = [notice.title, ...notice.complexes, ...notice.districts].map(normalizeName).join(' ');
    if (!searchable.includes(normalizedKeyword)) continue;
    const complexes = notice.complexes.length ? notice.complexes : [''];
    for (const complexName of complexes) {
      if (notice.complexes.length > 1 && !normalizeName(`${complexName} ${notice.title}`).includes(normalizedKeyword) && !notice.districts.some((district) => normalizeName(district).includes(normalizedKeyword))) continue;
      results.push({
        id: `notice-${notice.id}-${complexName}`,
        source: 'notice',
        complexName: complexName || notice.title,
        area: [notice.region, notice.districts[0]].filter(Boolean).join(' '),
        regionKey: notice.regionKeys[0],
        suplyTy: notice.supplyType || undefined,
        houseTy: notice.houseType || undefined,
        housingTypes: [],
        noticeTitle: notice.title,
        applyBegin: notice.applyBegin,
        applyEnd: notice.applyEnd,
        url: notice.url,
      });
    }
  }
  return results.sort((a, b) => (b.applyEnd || '').localeCompare(a.applyEnd || '')).slice(0, 20);
}
