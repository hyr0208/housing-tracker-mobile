import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRTC_CODES, cachedWaitingRows, fetchAllWaitingRows, findMatchingRows, housingTypeOf, normalizeName, searchComplexRows, useWaitingRowsCacheFile, warmAllWaitingRows } from './myhome-api.mjs';
import { fetchFloorPlans, fetchVacancyStatus, lhFileUrl, searchLhComplexList } from './lh-vacancy-api.mjs';
import { appleTransferStatus, createSessionToken, exchangeAuthorizationCode, resolveAppleUserId, revokeAppleToken, runAppleTransferTasks, verifyAppleIdentityToken, verifySessionToken } from './apple-auth.mjs';
import { verifyReviewAccount } from './review-auth.mjs';
import { fetchNotices, matchesNoticeAlert, recentClosedNotices, regionKeysOf, searchNotices, useNoticeArchiveFile } from './notice-api.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const stateDir = path.join(__dirname, 'data');
const statePath = path.join(stateDir, 'sync-state.json');
const accountsPath = path.join(stateDir, 'account-data.json');
const appleTokensPath = path.join(stateDir, 'apple-tokens.json');
const publicDir = path.join(__dirname, 'public');
// 홍보용 첫 화면, 앱스토어·플레이스토어에 등록하는 개인정보 처리방침과 계정 삭제 안내 페이지
const publicPages = {
  '': ['index.html', 'text/html; charset=utf-8'],
  '/img/icon.png': ['img/icon.png', 'image/png'],
  '/img/og.jpg': ['img/og.jpg', 'image/jpeg'],
  ...Object.fromEntries(['01-home', '02-wait-estimate', '03-notices', '04-waiting-explore', '05-complex-info', '06-schedule']
    .map((name) => [`/img/${name}.jpg`, [`img/${name}.jpg`, 'image/jpeg']])),
  '/privacy': ['privacy.html', 'text/html; charset=utf-8'],
  '/account-deletion': ['account-deletion.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  // 애드몹이 광고 판매자를 확인하는 파일. 스토어에 등록한 개발자 웹사이트(myturn) 루트에 있어야 한다.
  '/app-ads.txt': ['app-ads.txt', 'text/plain; charset=utf-8'],
};
const port = Number(process.env.PORT || 8787);
const syncIntervalMs = Number(process.env.SYNC_INTERVAL_MINUTES || 60) * 60 * 1000;
const runOnce = process.argv.includes('--once');
const kakaoAppId = process.env.KAKAO_APP_ID?.trim() || '';
if (!kakaoAppId) console.warn('KAKAO_APP_ID가 없어 카카오 토큰의 발급 앱을 확인하지 않습니다. 카카오 콘솔의 앱 ID를 설정하세요.');
// 계정 저장 요청이 비정상적으로 크면 서버 메모리를 쓰기 전에 끊는다.
const maxBodyBytes = 2 * 1024 * 1024;
useWaitingRowsCacheFile(path.join(stateDir, 'waiting-rows-cache.json'));
useNoticeArchiveFile(path.join(stateDir, 'notice-archive.json'));

const LATEST_APP_VERSIONS = {
  ios: { version: '1.0.3', url: 'https://apps.apple.com/kr/app/id6824419011', notes: '새 버전이 나왔어요. 최신 버전으로 업데이트해 주세요.' },
  android: { version: '1.0.3', url: 'https://play.google.com/store/apps/details?id=kr.co.uulab.housingtracker', notes: '새 버전이 나왔어요. 최신 버전으로 업데이트해 주세요.' },
};

// 신청 등록 검색에서 마이홈 지역 코드를 모집공고의 지역 이름(앱의 짧은 이름)으로 맞춘다.
const REGION_KEY_BY_BRTC_CODE = {
  11: '서울', 26: '부산', 27: '대구', 28: '인천', 29: '광주', 30: '대전', 31: '울산', 36: '세종', 41: '경기',
  42: '강원', 51: '강원', 43: '충북', 44: '충남', 45: '전북', 52: '전북', 46: '전남', 47: '경북', 48: '경남', 50: '제주',
};
function regionKeyOfBrtcCode(brtcCode) {
  return REGION_KEY_BY_BRTC_CODE[brtcCode] ?? '';
}
function brtcCodeOfRegionKey(regionKey) {
  return BRTC_CODES.find((code) => REGION_KEY_BY_BRTC_CODE[code] === regionKey) ?? '';
}

async function readState() {
  try {
    return JSON.parse(await fs.readFile(statePath, 'utf8'));
  } catch {
    return { applications: {} };
  }
}

async function writeState(state) {
  await fs.mkdir(stateDir, { recursive: true });
  await fs.writeFile(statePath, JSON.stringify(state, null, 2));
}

async function readAccounts() {
  try {
    return JSON.parse(await fs.readFile(accountsPath, 'utf8'));
  } catch {
    return {};
  }
}

async function writeAccounts(accounts) {
  await fs.mkdir(stateDir, { recursive: true });
  // 계정 데이터는 서버 사용자만 읽을 수 있게 저장한다.
  await fs.writeFile(accountsPath, JSON.stringify(accounts, null, 2), { mode: 0o600 });
  await fs.chmod(accountsPath, 0o600).catch(() => undefined);
}

async function readAppleTokens() {
  try {
    return JSON.parse(await fs.readFile(appleTokensPath, 'utf8'));
  } catch {
    return {};
  }
}

async function writeAppleTokens(tokens) {
  await fs.mkdir(stateDir, { recursive: true });
  await fs.writeFile(appleTokensPath, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

// Apple로 로그인한 적이 있는 계정 ID 목록. 앱을 다른 팀으로 이전할 때 사용자 ID를 옮기는 데 쓴다.
async function appleUserIds() {
  const [accounts, appleTokens] = await Promise.all([readAccounts(), readAppleTokens()]);
  return [...new Set([...Object.keys(accounts), ...Object.keys(appleTokens)].filter((userId) => userId.startsWith('apple:')))];
}

async function runAppleTransfer() {
  try {
    const result = await runAppleTransferTasks(stateDir, await appleUserIds());
    if (result.prepared || result.migrated || result.errors.length) console.log('Apple 사용자 이전 작업:', JSON.stringify(result));
  } catch (error) {
    console.warn('Apple 사용자 이전 작업 실패:', error instanceof Error ? error.message : error);
  }
}

// Apple 로그인 사용자는 서버 로그인 토큰('hts.'), 카카오 사용자는 카카오 access token으로 확인한다.
// 카카오 계정 ID는 기존 데이터와 호환되도록 접두어 없이, Apple 계정은 'apple:<sub>'로 구분한다.
async function getUserId(request) {
  const authorization = request.headers.authorization || '';
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return null;
  if (accessToken.startsWith('hts.')) return verifySessionToken(stateDir, accessToken);
  return kakaoUserIdFromToken(accessToken);
}

// 다른 카카오 앱에서 발급된 토큰으로 우리 계정 데이터에 접근하지 못하게, 토큰이 이 앱(KAKAO_APP_ID) 것인지 확인한다.
async function kakaoUserIdFromToken(accessToken) {
  if (!accessToken) return null;
  const response = await fetch('https://kapi.kakao.com/v1/user/access_token_info', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  const info = await response.json();
  if (kakaoAppId && String(info.app_id) !== kakaoAppId) return null;
  return info.id ? String(info.id) : null;
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBodyBytes) throw new Error('요청이 너무 큽니다.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

async function sendExpoPush(token, title, body) {
  if (!token || !token.startsWith('ExponentPushToken')) return false;
  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: token, title, body, sound: 'default', priority: 'high' }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function syncApplication(application) {
  const state = await readState();
  const incoming = Object.fromEntries(Object.entries(application).filter(([, value]) => value !== undefined));
  const current = state.applications[application.id] ?? incoming;
  // 같은 지역의 신청들이 한 번 받은 목록을 함께 쓴다. 자동 확인 주기마다 한 번씩만 새로 받는다.
  const regionRows = await fetchAllWaitingRows(incoming.brtcCode, { maxAgeMs: syncIntervalMs - 5 * 60 * 1000 });
  // 대기현황 목록에서 지켜보기로 등록한 단지는 단지 번호를 알고 있어서, 이름이 비슷한 다른 단지가 섞이지 않게 번호로 먼저 좁힌다.
  const sameComplexRows = incoming.hsmpSn ? regionRows.filter((row) => String(row.hsmpSn) === String(incoming.hsmpSn)) : [];
  // 지켜보기는 주택형을 고르지 않으므로 단지 전체(모든 주택형) 대기인원을 합쳐서 본다.
  const isWatch = incoming.watch === true || current.watch === true;
  const rows = sameComplexRows.length > 0 ? sameComplexRows : regionRows;
  // 단지 번호로 찾았으면 '단지+면적'처럼 이름 표기가 다른 줄도 같은 단지라서 그대로 쓴다. 대기현황 목록의 합계와 맞춘다.
  const allMatches = isWatch && sameComplexRows.length > 0 ? sameComplexRows : findMatchingRows(rows, { ...incoming, housingType: undefined });
  const matches = isWatch && sameComplexRows.length > 0 ? sameComplexRows : findMatchingRows(rows, incoming);

  if (matches.length === 0) {
    state.applications[application.id] = { ...current, ...incoming, status: 'no_match', checkedAt: new Date().toISOString() };
    await writeState(state);
    return {
      id: application.id,
      status: 'no_match',
      matches: [],
      message: allMatches.length > 0
        ? '단지는 찾았지만 등록한 주택형의 공개 현황이 없어요. 주택형 표기를 확인해주세요.'
        : '공개 대기현황 API에서 일치하는 단지를 찾지 못했어요. 공식 단지명을 확인해주세요.',
    };
  }

  const row = matches[0];
  const housingTypeLabel = incoming.housingType || housingTypeOf(row);
  const housingTypeText = housingTypeLabel ? `${housingTypeLabel}${String(housingTypeLabel).endsWith('형') ? '' : '형'}` : '공개 대기인원';
  const nextWaitCount = isWatch ? allMatches.reduce((sum, item) => sum + Number(item.waitCo ?? 0), 0) : Number(row.waitCo ?? 0);
  const publicMoveOutCount = isWatch ? allMatches.reduce((sum, item) => sum + Number(item.trmnatCo ?? 0), 0) : Number(row.trmnatCo ?? 0);
  const publicWaitBreakdown = allMatches.reduce((groups, item) => {
    const label = housingTypeOf(item);
    const existing = groups.find((group) => group.label === label);
    // trmnatCo는 마이홈이 공개하는 최근 1년 퇴거(계약 해지) 세대 수다.
    if (existing) {
      existing.count += Number(item.waitCo ?? 0);
      existing.moveOut += Number(item.trmnatCo ?? 0);
    } else groups.push({ label, count: Number(item.waitCo ?? 0), moveOut: Number(item.trmnatCo ?? 0) });
    return groups;
  }, []);
  const previousWaitCount = current.publicWaitCount;
  const changed = typeof previousWaitCount === 'number' && previousWaitCount !== nextWaitCount;
  const checkedAt = new Date().toISOString();
  // 대기인원이 바뀔 때만 기록해 앱이 입주까지 예상 기간을 계산하게 한다. 단지·주택형이 바뀌면 처음부터 다시 쌓는다.
  const sameTarget = current.complexName === incoming.complexName && current.housingType === incoming.housingType;
  const previousHistory = sameTarget && Array.isArray(current.publicWaitHistory) ? current.publicWaitHistory : [];
  const lastSnapshot = previousHistory[previousHistory.length - 1];
  const publicWaitHistory = lastSnapshot?.count === nextWaitCount
    ? previousHistory
    : [...previousHistory, { count: nextWaitCount, recordedAt: checkedAt }].slice(-120);
  const next = {
    ...current,
    ...incoming,
    status: 'synced',
    publicWaitCount: nextWaitCount,
    publicWaitBreakdown,
    publicMoveOutCount,
    publicWaitPreviousCount: previousWaitCount,
    publicWaitHistory,
    publicWaitUpdatedAt: checkedAt,
    checkedAt,
    matched: row,
  };
  state.applications[application.id] = next;
  await writeState(state);

  if (changed && isWatch) {
    const decrease = previousWaitCount - nextWaitCount;
    const body = decrease > 0
      ? `대기인원이 ${previousWaitCount}명 → ${nextWaitCount}명으로 ${decrease}명 줄었어요.`
      : `대기인원이 ${previousWaitCount}명 → ${nextWaitCount}명으로 바뀌었어요.`;
    await sendExpoPush(incoming.pushToken ?? current.pushToken, `${row.hsmpNm} 대기현황 변동 (지켜보는 단지)`, body);
  } else if (changed) {
    const decrease = previousWaitCount - nextWaitCount;
    const body = decrease > 0
      ? `${housingTypeText} 대기인원이 ${previousWaitCount}명 → ${nextWaitCount}명으로 줄었어요. 내 순번도 최대 ${decrease}칸 앞당겨졌을 수 있어요.`
      : `${housingTypeText} 대기인원이 ${previousWaitCount}명 → ${nextWaitCount}명으로 변경됐어요.`;
    await sendExpoPush(incoming.pushToken, `${row.hsmpNm} ${housingTypeText} 대기현황 변동`, body);
  }

  return { id: application.id, status: 'synced', changed, publicWaitCount: nextWaitCount, previousWaitCount, publicWaitBreakdown, publicMoveOutCount, publicWaitHistory, matched: row };
}

function formatVacancyLabel(label) {
  // '21A(지역전략산업종사자)' → '21A형(지역전략산업종사자)'
  return String(label).replace(/^(\d+[A-Za-z0-9]*)(?![A-Za-z0-9형])/, '$1형');
}

function describeVacancyChanges(previousRows, nextRows) {
  const previous = new Map(previousRows.map((row) => [row.label, row.count]));
  const next = new Map(nextRows.map((row) => [row.label, row.count]));
  const labels = [...new Set([...previous.keys(), ...next.keys()])];
  return labels
    .filter((label) => (previous.get(label) ?? 0) !== (next.get(label) ?? 0))
    .map((label) => `${formatVacancyLabel(label)} ${previous.get(label) ?? 0}호 → ${next.get(label) ?? 0}호`);
}

async function syncVacancy(application) {
  // 앱에서 열 때 바로 보이도록 3시간마다 새로 받아 캐시를 데워 둔다.
  const result = await fetchVacancyStatus(application, { maxAgeMs: 3 * 60 * 60 * 1000 });
  if (result.status === 'no_match') return { id: application.id, status: 'no_match', changed: false };

  const state = await readState();
  const current = state.applications[application.id];
  if (!current) return { id: application.id, status: 'removed', changed: false };

  const previousRows = current.vacancyRows;
  const changes = Array.isArray(previousRows) ? describeVacancyChanges(previousRows, result.rows) : [];
  state.applications[application.id] = {
    ...current,
    vacancyRows: result.rows,
    vacancyPreviousRows: previousRows,
    vacancyCheckedAt: new Date().toISOString(),
  };
  await writeState(state);

  if (changes.length > 0) {
    const summary = changes.length > 2 ? `${changes.slice(0, 2).join(', ')} 외 ${changes.length - 2}건` : changes.join(', ');
    const body = `공가 호수가 바뀌었어요: ${summary}`;
    await sendExpoPush(current.pushToken, `${result.complexName} 공가현황 변동`, body);
  }

  return { id: application.id, status: result.status, changed: changes.length > 0, changes };
}

async function syncAll() {
  const state = await readState();
  const registrations = Object.values(state.applications);
  const results = [];
  for (const application of registrations) {
    try {
      results.push(await syncApplication(application));
    } catch (error) {
      results.push({ id: application.id, status: 'error', message: error instanceof Error ? error.message : '동기화 오류' });
    }
    // 공가현황은 대기현황 조회 실패와 별개로 확인한다.
    try {
      const vacancy = await syncVacancy(application);
      results.push({ ...vacancy, type: 'vacancy' });
    } catch (error) {
      results.push({ id: application.id, type: 'vacancy', status: 'error', message: error instanceof Error ? error.message : '공가현황 확인 오류' });
    }
  }
  try {
    results.push(await syncNotices());
  } catch (error) {
    results.push({ type: 'notices', status: 'error', message: error instanceof Error ? error.message : '모집공고 확인 오류' });
  }
  return results;
}

// 새로 올라온 모집공고를 찾아, 관심 지역·공급유형을 등록한 기기에 알린다.
// 처음 실행할 때는 이미 올라와 있던 공고를 모두 본 것으로 기록만 하고 알리지 않는다.
async function syncNotices() {
  const notices = await fetchNotices({ force: true });
  const state = await readState();
  const isFirstRun = !Array.isArray(state.seenNoticeIds);
  const seen = new Set(state.seenNoticeIds ?? []);
  const fresh = isFirstRun ? [] : notices.filter((notice) => !seen.has(notice.id));
  let sent = 0;
  for (const [pushToken, alert] of Object.entries(state.noticeAlerts ?? {})) {
    const matched = fresh.filter((notice) => matchesNoticeAlert(notice, alert));
    if (matched.length === 0) continue;
    const [first] = matched;
    const where = [first.region, first.districts[0]].filter(Boolean).join(' ');
    const title = matched.length > 1 ? `새 모집공고 ${matched.length}건` : `새 모집공고 · ${first.supplyType}`;
    const period = first.applyBegin ? ` · 접수 ${first.applyBegin.slice(5).replace('-', '.')}~${first.applyEnd.slice(5).replace('-', '.')}` : '';
    const body = matched.length > 1 ? `${first.title} 외 ${matched.length - 1}건이 올라왔어요.` : `${first.title} (${where}${period})`;
    if (await sendExpoPush(pushToken, title, body)) sent += 1;
  }
  // 목록에서 내려간 공고 ID가 끝없이 쌓이지 않도록 최근 것만 남긴다.
  const nextSeen = [...new Set([...notices.map((notice) => notice.id), ...seen])].slice(0, 3000);
  const latest = await readState();
  latest.seenNoticeIds = nextSeen;
  await writeState(latest);
  return { type: 'notices', status: 'synced', total: notices.length, fresh: fresh.length, sent };
}

const server = http.createServer(async (request, response) => {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS' });
    response.end();
    return;
  }

  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  try {
    const page = publicPages[url.pathname.replace(/\/$/, '')];
    if (request.method === 'GET' && page) {
      const [file, contentType] = page;
      response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=300' });
      response.end(await fs.readFile(path.join(publicDir, file)));
      return;
    }

    // 검색엔진이 소개 페이지를 찾을 수 있게 한다. API 주소(housing-api)는 색인하지 않고 myturn 주소만 알린다.
    if (request.method === 'GET' && url.pathname === '/robots.txt') {
      const isLanding = (request.headers.host || '').startsWith('myturn.');
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(isLanding ? 'User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: https://myturn.yyyerin.co.kr/sitemap.xml\n' : 'User-agent: *\nDisallow: /\n');
      return;
    }
    if (request.method === 'GET' && url.pathname === '/sitemap.xml') {
      response.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      response.end('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://myturn.yyyerin.co.kr/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>\n  <url><loc>https://myturn.yyyerin.co.kr/privacy</loc><changefreq>yearly</changefreq><priority>0.3</priority></url>\n</urlset>\n');
      return;
    }

    // 카페 글 등에 하나만 걸어 두면 아이폰은 앱스토어, 안드로이드는 플레이스토어, 그 밖에는 소개 페이지로 보낸다.
    if (request.method === 'GET' && url.pathname.replace(/\/$/, '') === '/download') {
      const userAgent = request.headers['user-agent'] || '';
      const location = /iPhone|iPad|iPod/i.test(userAgent) ? 'https://apps.apple.com/kr/app/id6824419011'
        : /Android/i.test(userAgent) ? 'https://play.google.com/store/apps/details?id=kr.co.uulab.housingtracker'
          : '/';
      response.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    // 앱이 스토어에 새 버전이 나왔는지 확인할 때 쓴다. 스토어 심사를 통과해 공개되면 여기 버전을 올린다.
    if (request.method === 'GET' && url.pathname === '/api/app-version') {
      sendJson(response, 200, LATEST_APP_VERSIONS);
      return;
    }

    // Apple 로그인 사용자 이전 진행 상황(개수만)
    if (request.method === 'GET' && url.pathname === '/api/apple-transfer/status') {
      sendJson(response, 200, await appleTransferStatus(stateDir, await appleUserIds()));
      return;
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      sendJson(response, 200, { ok: true, service: 'public-waiting-sync' });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/apple') {
      const { identityToken, authorizationCode } = await readBody(request);
      let apple;
      try {
        apple = await verifyAppleIdentityToken(identityToken);
      } catch (error) {
        sendJson(response, 401, { error: error instanceof Error ? error.message : 'Apple 로그인 확인에 실패했어요.' });
        return;
      }
      // 앱을 다른 팀으로 옮긴 뒤에는 같은 사람도 새 ID로 들어와서, 옮겨 둔 별칭으로 원래 계정을 찾는다.
      const userId = await resolveAppleUserId(stateDir, `apple:${apple.sub}`);
      const refreshToken = await exchangeAuthorizationCode(stateDir, authorizationCode).catch(() => null);
      if (refreshToken) {
        const appleTokens = await readAppleTokens();
        appleTokens[userId] = refreshToken;
        await writeAppleTokens(appleTokens);
      }
      sendJson(response, 200, { token: await createSessionToken(stateDir, userId), userId });
      return;
    }

    // 카카오 SDK는 앱에서 최신 access token 문자열을 꺼내 주지 않아서, 로그인 직후 한 번 확인하고 서버 로그인 토큰으로 바꿔 준다.
    if (request.method === 'POST' && url.pathname === '/api/auth/kakao') {
      const { accessToken } = await readBody(request);
      const userId = await kakaoUserIdFromToken(accessToken);
      if (!userId) {
        sendJson(response, 401, { error: '카카오 로그인 확인에 실패했어요. 다시 로그인해주세요.' });
        return;
      }
      sendJson(response, 200, { token: await createSessionToken(stateDir, userId), userId });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/review') {
      const { username, password } = await readBody(request);
      const userId = await verifyReviewAccount(stateDir, username, password);
      if (!userId) {
        sendJson(response, 401, { error: '아이디 또는 비밀번호가 맞지 않아요.' });
        return;
      }
      sendJson(response, 200, { token: await createSessionToken(stateDir, userId), userId });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/notices') {
      const notices = await fetchNotices();
      // 접수 중인 공고 뒤에 최근 30일 안에 마감된 공고를 붙인다(앱에서 '마감 숨기기'로 가린다).
      sendJson(response, 200, { notices: [...notices, ...recentClosedNotices(new Set(notices.map((notice) => notice.id)))] });
      return;
    }

    // 새 공고 알림 조건은 로그인 없이도 쓸 수 있게 푸시 토큰 단위로 저장한다.
    if (request.method === 'PUT' && url.pathname === '/api/notice-alerts') {
      const { pushToken, enabled, regions, supplyTypes } = await readBody(request);
      if (typeof pushToken !== 'string' || !pushToken.startsWith('ExponentPushToken')) {
        sendJson(response, 400, { error: '알림을 받을 기기 정보가 없어요. 알림 권한을 확인해주세요.' });
        return;
      }
      const state = await readState();
      state.noticeAlerts = state.noticeAlerts ?? {};
      const cleanList = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string').slice(0, 30) : []);
      if (enabled && cleanList(regions).length > 0) {
        state.noticeAlerts[pushToken] = { regions: cleanList(regions), supplyTypes: cleanList(supplyTypes), updatedAt: new Date().toISOString() };
      } else {
        delete state.noticeAlerts[pushToken];
      }
      await writeState(state);
      sendJson(response, 200, { ok: true, enabled: Boolean(state.noticeAlerts[pushToken]) });
      return;
    }

    if ((request.method === 'GET' || request.method === 'PUT' || request.method === 'DELETE') && url.pathname === '/api/account') {
      const userId = await getUserId(request);
      if (!userId) {
        sendJson(response, 401, { error: '유효한 로그인이 필요합니다.' });
        return;
      }
      const accounts = await readAccounts();
      if (request.method === 'GET') {
        sendJson(response, 200, { data: accounts[userId] ?? null });
        return;
      }
      if (request.method === 'DELETE') {
        // 계정 데이터와 함께, 알림용으로 등록된 신청 정보(푸시 토큰 포함)도 지운다.
        const applicationIds = (accounts[userId]?.applications ?? []).map((application) => application.id).filter(Boolean);
        const pushToken = accounts[userId]?.pushToken;
        delete accounts[userId];
        await writeAccounts(accounts);
        if (userId.startsWith('apple:')) {
          const appleTokens = await readAppleTokens();
          await revokeAppleToken(stateDir, appleTokens[userId]).catch(() => false);
          delete appleTokens[userId];
          await writeAppleTokens(appleTokens);
        }
        if (applicationIds.length > 0 || pushToken) {
          const state = await readState();
          for (const id of applicationIds) delete state.applications[id];
          if (pushToken && state.noticeAlerts) delete state.noticeAlerts[pushToken];
          await writeState(state);
        }
        sendJson(response, 200, { ok: true, removedApplications: applicationIds.length });
        return;
      }
      const data = await readBody(request);
      if (!Array.isArray(data.applications) || !Array.isArray(data.tasks) || !Array.isArray(data.notifications)) {
        sendJson(response, 400, { error: '저장할 계정 정보 형식이 올바르지 않습니다.' });
        return;
      }
      // 앱에서 삭제한 신청은 알림 대상에서도 뺀다. 이전 계정 목록에서 빠진 것, 삭제 기록에 있는 것,
      // 이 기기 푸시 토큰으로 등록됐지만 계정 목록에 없는 것(동기화가 안 되던 때 남은 것)을 지운다.
      const keptIds = new Set(data.applications.map((application) => application?.id).filter(Boolean));
      const removedIds = new Set([
        ...(accounts[userId]?.applications ?? []).map((application) => application?.id),
        ...(Array.isArray(data.deletedApplicationIds) ? data.deletedApplicationIds : []),
      ].filter((id) => typeof id === 'string' && !keptIds.has(id)));
      accounts[userId] = data;
      await writeAccounts(accounts);
      const state = await readState();
      let removed = 0;
      for (const [id, registration] of Object.entries(state.applications)) {
        const orphan = typeof data.pushToken === 'string' && registration.pushToken === data.pushToken && !keptIds.has(id);
        if (removedIds.has(id) || orphan) {
          delete state.applications[id];
          removed += 1;
        }
      }
      if (removed > 0) await writeState(state);
      sendJson(response, 200, { ok: true });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/waiting-status') {
      const application = {
        brtcCode: url.searchParams.get('brtcCode'),
        signguCode: url.searchParams.get('signguCode') || undefined,
        suplyTy: url.searchParams.get('suplyTy') || undefined,
        houseTy: url.searchParams.get('houseTy') || undefined,
        complexName: url.searchParams.get('complexName') || '',
      };
      if (!application.brtcCode) {
        sendJson(response, 400, { error: '광역시도 코드(brtcCode)가 필요합니다.' });
        return;
      }
      const rows = await fetchAllWaitingRows(application.brtcCode);
      sendJson(response, 200, { rows: findMatchingRows(rows, application), totalCount: rows.length });
      return;
    }

    // 지역의 모든 단지를 대기인원이 적은 순으로 묶어 보여준다(로그인 없이 쓰는 대기현황 탐색).
    if (request.method === 'GET' && url.pathname === '/api/waiting-explore') {
      const brtcCode = url.searchParams.get('brtcCode') || '';
      if (!brtcCode) {
        sendJson(response, 400, { error: '지역을 골라 주세요.' });
        return;
      }
      const rows = await fetchAllWaitingRows(brtcCode);
      const complexes = new Map();
      for (const row of rows) {
        const id = String(row.hsmpSn ?? `${row.hsmpNm}|${row.suplyTyNm}`);
        const complex = complexes.get(id) ?? {
          id,
          complexName: row.hsmpNm,
          region: row.brtcNm,
          district: row.signguNm,
          address: row.rnAdres,
          supplyType: row.suplyTyNm,
          institution: row.rtsInsttNm,
          totalWait: 0,
          types: [],
        };
        const count = Number(row.waitCo ?? 0);
        complex.totalWait += count;
        complex.types.push({ label: housingTypeOf(row), count, moveOut: Number(row.trmnatCo ?? 0) });
        complexes.set(id, complex);
      }
      const list = [...complexes.values()].sort((a, b) => a.totalWait - b.totalWait || a.complexName.localeCompare(b.complexName, 'ko'));
      sendJson(response, 200, { complexes: list });
      return;
    }

    // 단지 정보의 단지 이미지·주택형 평면도. 이미지가 커서 목록과 따로, 누를 때 받아 온다.
    if (request.method === 'GET' && url.pathname === '/api/lh-floor-plans') {
      const planKey = url.searchParams.get('planKey') || '';
      if (planKey.split('|').length < 4) {
        sendJson(response, 400, { error: '평면도 정보가 없습니다.' });
        return;
      }
      sendJson(response, 200, { plans: await fetchFloorPlans(planKey) });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/api/lh-file') {
      const sn = url.searchParams.get('sn') || '';
      if (!/^\d+$/.test(sn)) {
        sendJson(response, 400, { error: '파일 번호가 필요합니다.' });
        return;
      }
      sendJson(response, 200, { url: await lhFileUrl(sn) ?? null });
      return;
    }

    // 공가현황 단지를 사용자가 직접 고를 수 있게 LH 부동산맵 단지를 검색한다.
    if (request.method === 'GET' && url.pathname === '/api/lh-complex-search') {
      const keyword = url.searchParams.get('keyword')?.trim() || '';
      if (!keyword) {
        sendJson(response, 400, { error: '검색어가 필요합니다.' });
        return;
      }
      sendJson(response, 200, { results: await searchLhComplexList(keyword, url.searchParams.get('brtcCode') || '') });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/complex-search') {
      const keyword = url.searchParams.get('keyword')?.trim() || '';
      const brtcCode = url.searchParams.get('brtcCode') || '';
      if (!keyword) {
        sendJson(response, 400, { error: '검색어가 필요합니다.' });
        return;
      }
      // 지역을 고르지 않으면 미리 받아 둔 전국 목록에서 찾아서, 지역 이름을 정확히 몰라도 단지명 일부로 찾을 수 있게 한다.
      let waitingResults;
      if (brtcCode) {
        waitingResults = searchComplexRows(await fetchAllWaitingRows(brtcCode), { keyword, brtcCode });
      } else {
        waitingResults = BRTC_CODES.flatMap((code) => searchComplexRows(cachedWaitingRows(code), { keyword, brtcCode: code }));
        const target = normalizeName(keyword);
        // 이름이 검색어와 같거나 검색어로 시작하는 단지를 먼저 보여준다.
        waitingResults.sort((a, b) => Number(!normalizeName(a.complexName).startsWith(target)) - Number(!normalizeName(b.complexName).startsWith(target)));
        waitingResults = waitingResults.slice(0, 30);
      }
      // 대기현황에 이미 있는 단지는 빼고, 아직 예비입주자 명부가 없는 모집공고(접수 중·발표 전)를 뒤에 붙인다.
      const listedNames = new Set(waitingResults.map((result) => normalizeName(result.complexName)));
      await fetchNotices().catch(() => undefined);
      const noticeResults = searchNotices(keyword, brtcCode ? regionKeyOfBrtcCode(brtcCode) : '')
        .filter((result) => !listedNames.has(normalizeName(result.complexName)))
        .map((result) => ({ ...result, brtcCode: brtcCode || brtcCodeOfRegionKey(result.regionKey) }));
      sendJson(response, 200, { results: [...waitingResults, ...noticeResults] });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/vacancy-status') {
      const application = {
        complexName: url.searchParams.get('complexName') || '',
        title: url.searchParams.get('title') || '',
        area: url.searchParams.get('area') || '',
        brtcCode: url.searchParams.get('brtcCode') || '',
        suplyTy: url.searchParams.get('suplyTy') || '',
        lhComplexId: url.searchParams.get('lhComplexId') || '',
        lhName: url.searchParams.get('lhName') || '',
      };
      // 예전 버전에서 지역 코드 없이 저장된 신청도 지역 이름(예: 충청북도 흥덕구)으로 코드를 구해 조회한다.
      if (!application.brtcCode) application.brtcCode = brtcCodeOfRegionKey(regionKeysOf(application.area)[0]);
      // 지역을 끝내 모르면(직접 입력한 신청) LH 부동산맵을 전국으로 찾는다.
      if (!application.complexName) {
        sendJson(response, 400, { error: '단지명이 필요합니다.' });
        return;
      }
      sendJson(response, 200, await fetchVacancyStatus(application));
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/applications/register') {
      const application = await readBody(request);
      if (!application.id || !application.brtcCode || !application.complexName) {
        sendJson(response, 400, { error: 'id, brtcCode, complexName이 필요합니다.' });
        return;
      }
      const state = await readState();
      state.applications[application.id] = { ...state.applications[application.id], ...application };
      await writeState(state);
      sendJson(response, 200, { ok: true, id: application.id });
      return;
    }

    // 지켜보기를 그만두면 서버 확인 목록에서도 뺀다. 신청 내역 ID는 지우지 못하게 지켜보기 ID만 받는다.
    if (request.method === 'POST' && url.pathname === '/api/applications/unregister') {
      const { id } = await readBody(request);
      if (typeof id !== 'string' || !id.startsWith('watch-')) {
        sendJson(response, 400, { error: '지켜보기 ID가 필요합니다.' });
        return;
      }
      const state = await readState();
      delete state.applications[id];
      await writeState(state);
      sendJson(response, 200, { ok: true });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/sync') {
      const application = await readBody(request);
      if (application.id) {
        sendJson(response, 200, await syncApplication(application));
      } else {
        sendJson(response, 200, { results: await syncAll() });
      }
      return;
    }

    sendJson(response, 404, { error: 'Not found' });
  } catch (error) {
    sendJson(response, 500, { error: error instanceof Error ? error.message : '서버 오류' });
  }
});

if (runOnce) {
  void syncAll().then(() => process.exit(0)).catch(() => process.exit(1));
} else {
  server.listen(port, () => {
    console.log(`공개 대기현황 서버 실행: http://localhost:${port}`);
    console.log(`자동 확인 주기: ${Math.round(syncIntervalMs / 60000)}분`);
  });
  void syncAll().catch(() => undefined);
  setInterval(() => { void syncAll(); }, syncIntervalMs);
  // 앱 이전 준비(이전용 ID 받기)와 이전 후 사용자 ID 교환. 새로 Apple 로그인한 사용자도 다음 확인 때 함께 준비된다.
  void runAppleTransfer();
  setInterval(() => { void runAppleTransfer(); }, syncIntervalMs);
  void warmAllWaitingRows();
  setInterval(() => { void warmAllWaitingRows(); }, 60 * 60 * 1000);
}
