export type ComplexSearchResult = {
  id: string;
  complexName: string;
  area: string;
  brtcCode: string;
  suplyTy?: string;
  houseTy?: string;
  address?: string;
  housingTypes: string[];
  /** 'notice'면 대기현황 명부가 아직 없는 모집공고(접수 중·발표 전)에서 찾은 결과다. */
  source?: 'waiting' | 'notice';
  noticeTitle?: string;
  applyBegin?: string;
  applyEnd?: string;
};

const syncServerUrl = (process.env.EXPO_PUBLIC_SYNC_SERVER_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');

const normalize = (value = '') => value.toLowerCase().replace(/[^가-힣a-z0-9]/g, '');

/**
 * 직접 입력한 단지명을 마이홈 공식 단지로 맞춘다. 이름이 같거나 그 이름으로 시작하는 대기현황 단지가 하나뿐일 때만 고른다.
 * 지역 코드가 없으면 대기현황·공가현황을 조회할 수 없어서, 저장할 때와 앱을 열 때 한 번씩 시도한다.
 */
export async function resolveComplex(complexName: string, suplyTy?: string): Promise<ComplexSearchResult | undefined> {
  const target = normalize(complexName);
  if (target.length < 2) return undefined;
  const results = (await searchComplexes(complexName, undefined)).filter((result) => result.source !== 'notice' && result.brtcCode);
  const sameSupply = (result: ComplexSearchResult) => !suplyTy || !result.suplyTy || normalize(result.suplyTy) === normalize(suplyTy);
  const exact = results.filter((result) => normalize(result.complexName) === target && sameSupply(result));
  if (exact.length >= 1 && new Set(exact.map((result) => result.complexName + result.area)).size === 1) return exact[0];
  const prefix = results.filter((result) => normalize(result.complexName).startsWith(target) && sameSupply(result));
  if (new Set(prefix.map((result) => result.complexName + result.area)).size === 1) return prefix[0];
  // '청주가경6단지'와 '청주가경 주공6단지'처럼 글자가 순서대로 다 들어 있는 단지가 하나뿐이면 그 단지로 본다.
  const loose = results.filter((result) => {
    let index = 0;
    for (const char of normalize(result.complexName)) if (char === target[index]) index += 1;
    return index === target.length && sameSupply(result);
  });
  return new Set(loose.map((result) => result.complexName + result.area)).size === 1 ? loose[0] : undefined;
}

// brtcCode를 비우면 전국에서 찾는다.
export async function searchComplexes(keyword: string, brtcCode: string | undefined, signal?: AbortSignal): Promise<ComplexSearchResult[]> {
  const query = new URLSearchParams({ keyword, ...(brtcCode ? { brtcCode } : {}) });
  let response: Response;
  try {
    response = await fetch(`${syncServerUrl}/api/complex-search?${query.toString()}`, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해주세요.');
  }
  // 서버 내부 오류나 프록시 HTML 응답은 원문 대신 안내 문구로 바꿔 보여준다.
  const body = await response.json().catch(() => ({})) as { results?: ComplexSearchResult[]; error?: string };
  if (response.status >= 500 || (response.ok && !body.results)) throw new Error('공고 정보를 불러오지 못했어요. 잠시 후 다시 시도해주세요.');
  if (!response.ok) throw new Error(body.error || '공고 검색에 실패했어요.');
  return body.results ?? [];
}
