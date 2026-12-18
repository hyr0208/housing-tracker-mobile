const LH_BASE_URL = 'https://apply.lh.or.kr/lhapply/land';
const cache = new Map();
// LH 공가 호수는 매월 말 기준으로 바뀌어서 길게 캐시한다. 주기 동기화는 이보다 짧은 간격으로 새로 받아 캐시를 데워 두고,
// 앱에서 여는 조회는 캐시가 있으면 바로 돌려줘서 LH 부동산맵이 느릴 때도 기다리지 않게 한다.
const cacheTtlMs = 6 * 60 * 60 * 1000;
// 단지명 → LH 단지 매칭은 거의 안 바뀌어서, 다음 조회 때 단지 검색(가장 느린 단계)을 건너뛴다.
const complexCache = new Map();
const complexCacheTtlMs = 7 * 24 * 60 * 60 * 1000;

function normalize(value = '') {
  return String(value).toLowerCase().replace(/[^가-힣a-z0-9]/g, '');
}

function decodeHtml(value = '') {
  return value
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function textOnly(value = '') {
  return decodeHtml(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// LH 부동산맵은 가끔 한 요청만 오래 걸려서, 시간이 넘으면 한 번 더 시도한다.
async function lhPost(path, body) {
  try {
    return await lhPostOnce(path, body, 12000);
  } catch (error) {
    if (!/시간이 초과/.test(error?.message ?? '')) throw error;
    // LH가 몰릴 때는 응답이 20초 넘게 걸리기도 해서 두 번째는 넉넉히 기다린다.
    return lhPostOnce(path, body, 35000);
  }
}

async function lhPostOnce(path, body, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${LH_BASE_URL}/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'User-Agent': 'Mozilla/5.0',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`LH 부동산맵 응답 오류 (${response.status})`);
    return response;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('LH 공가 현황 조회 시간이 초과됐어요.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function searchLhPage(keyword, brtcCode, page) {
  const response = await lhPost('dstRthoSearch.do', {
    srchUppAisTpCd: '061339',
    uppAisTpCd: '06',
    aisTpCd: '',
    cnpCd: brtcCode,
    searchText: keyword,
    bzdtSs: '',
    minDdoAr: '',
    maxDdoAr: '',
    searchPage: page,
  });
  const payload = await response.json();
  if (!Array.isArray(payload.searchList)) throw new Error('LH 단지 검색 결과를 읽을 수 없어요.');
  return payload;
}

// 첫 페이지로 전체 건수를 알고 나면 나머지 페이지(최대 10쪽)는 한꺼번에 받는다.
async function searchLhComplexes(keyword, brtcCode) {
  const first = await searchLhPage(keyword, brtcCode, 1);
  const all = [...first.searchList];
  const totalCount = Number(first.pageTotalCnt || first.searchList[0]?.allCnt || all.length);
  if (all.length === 0 || all.length >= totalCount) return all;
  const pageCount = Math.min(10, Math.ceil(totalCount / all.length));
  const rest = await Promise.all(Array.from({ length: pageCount - 1 }, (_, index) => searchLhPage(keyword, brtcCode, index + 2)));
  for (const payload of rest) all.push(...payload.searchList);
  return all;
}

// 이름이 비슷한 단지가 여럿 나올 수 있어서(예: 위례31·위례35단지) 점수로 고른다.
// 단지명이 같으면 가장 높고, 공급유형(국민임대 등)과 시군구가 맞으면 더한다. 애매하면 엉뚱한 단지를 보여주느니 '못 찾음'으로 둔다.
// short의 글자가 long 안에 순서대로 다 들어 있는지.
function isInOrder(short, long) {
  let index = 0;
  for (const char of long) if (char === short[index]) index += 1;
  return index === short.length;
}

// 이름의 핵심만 남긴다. 마이홈 '등촌 주공11단지' → '등촌11', LH '서울등촌11' → '서울등촌11'.
// LH는 앞에 시 이름을 붙이는 경우가 많아서, 둘 중 하나가 다른 쪽 끝부분과 같으면 같은 단지로 본다.
const NAME_NOISE = /(주공|휴먼시아|엘에이치|lh|천년나무|아파트|단지|마을|국민임대|영구임대|행복주택|공공임대|임대주택|임대|\(.*?\))/g;
function coreName(value = '') {
  // '백운2차' ↔ '백운 2단지'처럼 번호 뒤 '차'도 뗀다.
  // LH '평택소사벌 A-2블록' ↔ 마이홈 '소사벌휴먼시아2단지'처럼 블록 번호를 단지 번호로 본다.
  return normalize(String(value).replace(/\(.*?\)/g, '')).replace(NAME_NOISE, '').replace(/(\d+)차/g, '$1').replace(/[a-z]?(\d+)(블록|bl)/g, '$1');
}

// 마이홈 '10년임대·50년임대'는 LH에서 '공공임대'로 나온다.
function supplyGroup(value = '') {
  const name = normalize(value);
  return /년임대|공공임대|분납/.test(name) ? '공공임대' : name;
}

function scoreLhComplex(row, { complexName, title, area, suplyTy }) {
  const name = normalize(row.sbdLgoNm);
  const target = normalize(complexName);
  let score = 0;
  if (name === target) score += 100;
  // '위례'처럼 너무 짧은 이름은 여러 단지에 걸리므로 포함 관계로는 고르지 않는다.
  else if (target && Math.min(name.length, target.length) >= 4 && (name.includes(target) || target.includes(name))) score += 50 - Math.min(20, Math.abs(name.length - target.length) * 2);
  else if (normalize(title).includes(name) && name.length >= 4) score += 25;
  else if (isInOrder(name, target) && name.length >= 4) score += 42; // 마이홈 '청주가경 주공6단지' ↔ LH '청주가경6'
  else {
    const lhCore = coreName(row.sbdLgoNm);
    const myCore = coreName(complexName);
    const shorter = lhCore.length < myCore.length ? lhCore : myCore;
    if (shorter.length >= 2 && (lhCore.endsWith(myCore) || myCore.endsWith(lhCore))) {
      // 번호가 있으면 꽤 확실하고, 이름만 같으면(예: 송정) 시군구까지 맞아야 넘도록 낮게 준다.
      score += /\d/.test(shorter) ? 45 : 25;
    } else if (myCore.length >= 2 && !/\d/.test(myCore) && lhCore.includes(myCore)) {
      // 마이홈엔 번호가 없고 LH엔 붙은 경우(괘법 ↔ 부산괘법 1단지). 끝부분이 같은 후보가 있으면 그쪽이 이기도록 조금 낮게 준다.
      score += 22;
    } else return 0;
  }
  const supply = supplyGroup(suplyTy);
  const rowSupply = supplyGroup(row.aisTpCdNm);
  if (supply && rowSupply) score += supply.includes(rowSupply) || rowSupply.includes(supply) ? 30 : -30;
  const district = normalize(row.sggCdNm);
  if (district && normalize(area).includes(district.replace(/(시|군|구)$/, ''))) score += 20;
  return score;
}

function findLhComplex(rows, { complexName, title, area, suplyTy }) {
  // MyHome and LH use different display names for a small number of complexes.
  const targets = [complexName, title].map(normalize).filter(Boolean);
  if (targets.some((target) => target.includes('성남산단3단지') || target.includes('성남재생산단a3'))) {
    const match = rows.find((row) => normalize(row.sbdLgoNm).includes('성남재생산단a3블록'));
    if (match) return match;
  }
  const ranked = rows
    .map((row) => ({ row, score: scoreLhComplex(row, { complexName, title, area, suplyTy }) }))
    .filter((item) => item.score >= 40)
    .sort((a, b) => b.score - a.score);
  if (ranked.length === 0) return undefined;
  if (ranked.length > 1 && ranked[0].score === ranked[1].score && ranked[0].score < 100) return undefined;
  return ranked[0].row;
}

function getKnownSearchAliases(complexName) {
  const target = normalize(complexName);
  if (target.includes('성남산단3단지')) return ['성남재생산단 A3블록'];
  return [];
}

function parseVacancyRows(html) {
  const section = html.match(/<div[^>]*id=["']rthoDiv04["'][\s\S]*?<\/div>\s*<button/i)?.[0] || '';
  const body = section.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i)?.[1] || '';
  const results = [];
  for (const row of body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => textOnly(cell[1]));
    if (cells.length < 2 || /공가 현황이 없습니다/.test(cells.join(' '))) continue;
    const countText = cells[1].replace(/,/g, '').match(/-?\d+/)?.[0];
    if (!countText) continue;
    results.push({ label: cells[0].replace(/^평형\s*/, ''), count: Number(countText) });
  }
  return results;
}

function sectionHtml(html, id) {
  const start = html.search(new RegExp(`id=["']${id}["']`));
  if (start < 0) return '';
  const next = html.slice(start + 1).search(/id=["']rthoDiv\d+["']/);
  return next < 0 ? html.slice(start) : html.slice(start, start + 1 + next);
}

function tableRows(section) {
  const body = section.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i)?.[1] || '';
  return [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) => row[1]);
}

// 모바일용 제목(<em class="mTit">)을 빼고 셀 값만 읽는다.
function cellTexts(rowHtml) {
  return [...rowHtml.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)]
    .map((cell) => textOnly(cell[1].replace(/<em class="mTit">[\s\S]*?<\/em>/gi, '')));
}

// LH 부동산맵 단지 팝업의 '단지정보', '주택형 안내', '공고현황' 탭을 읽는다. 임대료는 팝업에 없고 공고문에만 있다.
function parseComplexInfo(html) {
  const info = {};
  for (const row of tableRows(sectionHtml(html, 'rthoDiv01'))) {
    const cells = [...row.matchAll(/<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/gi)];
    for (const [, label, value] of cells) info[textOnly(label).replace(/\(.*\)/, '').trim()] = textOnly(value);
  }
  const planKeys = parsePlanKeys(html);
  const types = tableRows(sectionHtml(html, 'rthoDiv02'))
    .map((row) => ({ cells: cellTexts(row), untPytpAdmNo: row.match(/tab2Detail\('(\w+)'\)/)?.[1] }))
    .filter(({ cells }) => cells.length >= 4)
    .map(({ cells: [type, area, households, latestNotice, latestSupply], untPytpAdmNo }) => ({
      type,
      area: Number(area) || undefined,
      households: Number(households.replace(/,/g, '')) || undefined,
      latestNotice: latestNotice || undefined,
      latestSupply: Number(String(latestSupply || '').replace(/,/g, '')) || undefined,
      // 평면도는 누를 때 따로 받아 온다(이미지가 커서). 그때 쓸 LH 조회 값.
      planKey: untPytpAdmNo ? planKeys.get(untPytpAdmNo) : undefined,
    }));
  // 단지조감도·배치도 같은 단지 이미지. 실제 주소는 누를 때 getFilePath로 받아 온다.
  const images = [...html.matchAll(/imgInfo\(this, '(\d+)', `([^`]*)` , '([^']*)'/g)]
    .map(([, sn, desc, label]) => ({ sn, label: label || desc || '단지 이미지' }));
  const notices = tableRows(sectionHtml(html, 'rthoDiv03'))
    .map((row) => {
      const cells = cellTexts(row);
      const panId = row.match(/goWrtancDtl\('([^']+)','([^']*)','([^']*)','([^']*)'\)/);
      if (cells.length < 8) return null;
      return {
        title: cells[2],
        announcedAt: cells[5].replace(/\./g, '-'),
        closedAt: cells[6].replace(/\./g, '-'),
        status: cells[7],
        url: panId ? `https://apply.lh.or.kr/lhapply/apply/wt/wrtanc/selectWrtancInfo.do?panId=${panId[1]}&ccrCnntSysDsCd=${panId[2]}&uppAisTpCd=${panId[3]}&aisTpCd=${panId[4]}&mi=1026` : undefined,
      };
    })
    .filter(Boolean)
    .slice(0, 5);
  const phone = info['문의처']?.match(/\d{2,4}-\d{3,4}-\d{4}/)?.[0];
  if (!info['단지명'] && types.length === 0) return undefined;
  return {
    households: Number(String(info['세대수'] || '').replace(/,/g, '')) || undefined,
    moveInMonth: info['입주예정월'] || undefined,
    heating: info['난방방식'] || undefined,
    phone,
    address: info['소재지'] || undefined,
    types,
    notices,
    images,
  };
}

// 주택형 상세(평면도) 조회에 필요한 값을 화면 스크립트에서 읽는다. untPytpAdmNo → 'ltstAdmNo|ltrUntNo|sbdLgoNo|untPytpAdmNo|dngHsAdmNo'
function parsePlanKeys(html) {
  const flat = html.replace(/\s+/g, ' ');
  const keys = new Map();
  for (const m of flat.matchAll(/var ltstAdmNo = "(\w*)"; var ltrUntNo = "(\w*)"; var sbdLgoNo = "(\w*)"; var ltstAdmNo = "\w*"; var untPytpAdmNo = "(\w*)"; var dngHsAdmNo = "(\w*)";/g)) {
    keys.set(m[4], [m[1], m[2], m[3], m[4], m[5]].join('|'));
  }
  return keys;
}

const fileUrlCache = new Map();

/** LH 첨부파일 번호로 이미지 주소를 얻는다. 주소는 바뀌지 않아서 오래 기억한다. */
export async function lhFileUrl(sn) {
  if (fileUrlCache.has(sn)) return fileUrlCache.get(sn);
  const response = await lhPost('getFilePath.do', { cmnAhflSn: sn });
  const file = await response.json();
  const url = file?.cmnAhflPth && file?.cmnPhyAhflNm ? `https://apply.lh.or.kr/upload${file.cmnAhflPth}${file.cmnPhyAhflNm}` : undefined;
  if (url) fileUrlCache.set(sn, url);
  return url;
}

const floorPlanCache = new Map();

/** 주택형 평면도 이미지 목록. planKey는 단지 정보의 types[].planKey. */
export async function fetchFloorPlans(planKey) {
  if (floorPlanCache.has(planKey)) return floorPlanCache.get(planKey);
  const [ltstAdmNo, ltrUntNo, sbdLgoNo, untPytpAdmNo, dngHsAdmNo] = String(planKey).split('|');
  const response = await lhPost('gisRthoAhflPopup.do', { ltstAdmNo, ltrUntNo, sbdLgoNo, untPytpAdmNo, dngHsAdmNo: dngHsAdmNo || '' });
  const body = await response.json();
  const list = Array.isArray(body) ? body : Object.values(body ?? {}).find(Array.isArray) ?? [];
  const plans = [];
  for (const item of list) {
    const url = await lhFileUrl(String(item.CMN_AHFL_SN));
    if (url) plans.push({ url, label: item.IMG_AHFL_DESC || item.LS_SPL_INF_UPL_FL_DS_CD_NM || item.LCC_NT_FL_NM || '평면도' });
  }
  floorPlanCache.set(planKey, plans);
  return plans;
}

function getAreaSearchKeyword(area = '') {
  const cityOrDistrict = String(area).match(/[가-힣]+(?:특별자치시|특별시|광역시|시|군|구)/)?.[0];
  return cityOrDistrict?.replace(/(?:특별자치시|특별시|광역시|자치시|시|군|구)$/, '');
}

/** 사용자가 공가현황 단지를 직접 고를 때 쓰는 LH 단지 검색. */
export async function searchLhComplexList(keyword, brtcCode = '') {
  const rows = await searchLhComplexes(keyword, brtcCode);
  return rows.slice(0, 30).map((row) => ({
    id: `${row.sbdLgoNo}|${row.splTpCd}|${row.sn}`,
    name: row.sbdLgoNm,
    supplyType: row.aisTpCdNm,
    district: [row.cnpCdNm, row.sggCdNm].filter(Boolean).join(' '),
  }));
}

/** maxAgeMs를 주면 그보다 오래된 캐시는 새로 받는다(주기 동기화용). */
export async function fetchVacancyStatus({ complexName, title, area, brtcCode, suplyTy, lhComplexId, lhName }, { maxAgeMs = cacheTtlMs } = {}) {
  // 사용자가 직접 고른 LH 단지가 있으면 이름으로 찾지 않고 그 단지를 바로 연다.
  if (lhComplexId) {
    const [sbdLgoNo, splTpCd, sn] = String(lhComplexId).split('|');
    if (sbdLgoNo && splTpCd && sn) {
      const key = `id|${lhComplexId}`;
      const hit = cache.get(key);
      if (hit && Date.now() - hit.fetchedAt < maxAgeMs) return hit.result;
      return fetchComplexPopup({ sbdLgoNo, splTpCd, sn, sbdLgoNm: lhName || complexName }, lhName || complexName, key);
    }
  }
  const targetName = String(complexName || '').trim();
  const regionCode = String(brtcCode || '').trim();
  if (!targetName) throw new Error('단지명이 필요합니다.');

  const cacheKey = `${regionCode}|${normalize(targetName)}|${normalize(title || '')}|${normalize(suplyTy || '')}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < maxAgeMs) return cached.result;

  const knownComplex = complexCache.get(cacheKey);
  let lhComplex = knownComplex && knownComplex.expiresAt > Date.now() ? knownComplex.complex : undefined;
  if (!lhComplex) lhComplex = await findComplexOnLh({ targetName, title, area, regionCode, suplyTy });
  if (!lhComplex) {
    return {
      status: 'no_match',
      complexName: targetName,
      rows: [],
      message: 'LH 부동산맵에서 같은 단지를 찾지 못했어요. 이름이 비슷한 단지가 여럿이면 잘못 보여주지 않으려고 비워 둬요.',
    };
  }
  complexCache.set(cacheKey, { complex: lhComplex, expiresAt: Date.now() + complexCacheTtlMs });
  return fetchComplexPopup(lhComplex, targetName, cacheKey);
}

// 단지명·공고명으로는 동시에 찾고, 그래도 없을 때만 결과가 많은 시군구 이름으로 찾는다.
export async function findComplexOnLh({ targetName, title, area, regionCode, suplyTy }) {
  // LH 검색은 글자가 그대로 들어가야 찾아서, 마이홈식 이름(청주가경6단지)으로는 LH 이름(청주가경6)이 안 나온다.
  // '단지·아파트' 같은 꼬리를 뗀 이름과 끝 번호까지 뗀 이름으로도 찾는다.
  const trimmed = String(targetName).replace(/\(.*?\)/g, '').replace(/\s+/g, '').replace(/(단지|아파트|apt)$/i, '').replace(/주공|휴먼시아|LH|엘에이치/gi, '');
  const withoutNumber = trimmed.replace(/\d+$/, '');
  const core = coreName(targetName);
  const byName = [...new Set([...getKnownSearchAliases(targetName), targetName, title, trimmed, withoutNumber.length >= 2 ? withoutNumber : '', core.length >= 2 ? core : ''].map((value) => String(value || '').trim()).filter(Boolean))];
  const results = await Promise.all(byName.map((keyword) => searchLhComplexes(keyword, regionCode).catch((error) => error)));
  for (const rows of results) {
    if (Array.isArray(rows)) {
      const match = findLhComplex(rows, { complexName: targetName, title, area, suplyTy });
      if (match) return match;
    }
  }
  const areaKeyword = getAreaSearchKeyword(area);
  if (areaKeyword && !byName.includes(areaKeyword)) {
    const match = findLhComplex(await searchLhComplexes(areaKeyword, regionCode), { complexName: targetName, title, area, suplyTy });
    if (match) return match;
  }
  // 이름 검색이 모두 실패했다면 '없음'이 아니라 오류로 알린다.
  const failure = results.find((rows) => rows instanceof Error);
  if (failure) throw failure;
  return undefined;
}

async function fetchComplexPopup(lhComplex, targetName, cacheKey) {
  const response = await lhPost('gisRthoPopup.do', {
    sbdLgoNo: lhComplex.sbdLgoNo,
    splTpCd: lhComplex.splTpCd,
    sn: lhComplex.sn,
  });
  const html = await response.text();
  const rows = parseVacancyRows(html);
  const result = {
    status: rows.length ? 'synced' : 'no_data',
    complexName: lhComplex.sbdLgoNm || targetName,
    rows,
    complexInfo: parseComplexInfo(html),
    checkedAt: new Date().toISOString(),
    message: rows.length ? undefined : 'LH 부동산맵에 조회된 공가 현황이 없어요.',
    note: 'LH 공가 호수는 매월 말 기준으로 업데이트되며, 실제 공급 가능 호수와 다를 수 있어요.',
    sourceUrl: 'https://apply.lh.or.kr/lhapply/land/main.do?mi=1040',
  };
  cache.set(cacheKey, { result, fetchedAt: Date.now() });
  return result;
}
