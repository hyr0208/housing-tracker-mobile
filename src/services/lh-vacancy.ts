import type { ComplexInfo, VacancyBreakdown } from '@/data/storage';

export type VacancyStatusResult = {
  status: 'synced' | 'no_data' | 'no_match';
  complexName: string;
  rows: VacancyBreakdown[];
  complexInfo?: Omit<ComplexInfo, 'lhName'>;
  checkedAt?: string;
  note?: string;
  message?: string;
};

const syncServerUrl = (process.env.EXPO_PUBLIC_SYNC_SERVER_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');

export async function fetchLhVacancyStatus(application: {
  complexName?: string;
  title: string;
  area: string;
  brtcCode?: string;
  suplyTy?: string;
  lhComplex?: { id: string; name: string };
}): Promise<VacancyStatusResult> {
  const query = new URLSearchParams({
    complexName: application.complexName || application.title,
    title: application.title,
    area: application.area,
    brtcCode: application.brtcCode || '',
    suplyTy: application.suplyTy || '',
    ...(application.lhComplex ? { lhComplexId: application.lhComplex.id, lhName: application.lhComplex.name } : {}),
  });
  const response = await fetch(`${syncServerUrl}/api/vacancy-status?${query.toString()}`);
  const body = await response.json() as VacancyStatusResult & { error?: string };
  if (!response.ok) throw new Error(body.error || 'LH 공가 현황을 불러오지 못했어요.');
  return body;
}

export type LhComplexOption = { id: string; name: string; supplyType?: string; district?: string };

/** 공가현황 단지를 직접 고를 때 쓰는 LH 부동산맵 단지 검색. */
export async function searchLhComplexOptions(keyword: string, brtcCode?: string): Promise<LhComplexOption[]> {
  const query = new URLSearchParams({ keyword, ...(brtcCode ? { brtcCode } : {}) });
  const response = await fetch(`${syncServerUrl}/api/lh-complex-search?${query.toString()}`);
  const body = await response.json().catch(() => ({})) as { results?: LhComplexOption[]; error?: string };
  if (!response.ok) throw new Error(body.error || 'LH 단지를 찾지 못했어요. 잠시 후 다시 시도해 주세요.');
  return body.results ?? [];
}

export type LhImage = { url: string; label: string };

/** 주택형 평면도(와 투시도) 이미지 목록. */
export async function fetchFloorPlans(planKey: string): Promise<LhImage[]> {
  const response = await fetch(`${syncServerUrl}/api/lh-floor-plans?${new URLSearchParams({ planKey }).toString()}`);
  const body = await response.json().catch(() => ({})) as { plans?: LhImage[]; error?: string };
  if (!response.ok) throw new Error(body.error || '평면도를 불러오지 못했어요.');
  return body.plans ?? [];
}

/** 단지 이미지 번호로 실제 이미지 주소를 받는다. */
export async function fetchLhFileUrl(sn: string): Promise<string | undefined> {
  const response = await fetch(`${syncServerUrl}/api/lh-file?sn=${encodeURIComponent(sn)}`);
  const body = await response.json().catch(() => ({})) as { url?: string | null };
  return response.ok && body.url ? body.url : undefined;
}
