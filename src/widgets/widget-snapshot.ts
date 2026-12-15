import type { HousingApplication } from '@/data/storage';
import { estimateWait, shortWaitEstimate } from '@/services/wait-estimate';

/** 홈 화면 위젯에 보여줄 값. 위젯은 앱 데이터를 직접 못 읽어서 앱이 이 형태로 넘겨준다. */
export type WidgetSnapshot = {
  complexName: string;
  rank: string;
  estimate: string;
  detail: string;
};

export const EMPTY_WIDGET_SNAPSHOT: WidgetSnapshot = {
  complexName: '신청 내역이 없어요',
  rank: '-',
  estimate: '앱에서 신청을 등록해 주세요',
  detail: '',
};

// 홈 카드의 '가장 가까운 내 차례'와 같은 값(첫 신청)을 위젯에 보여준다.
export function buildWidgetSnapshot(application: HousingApplication | undefined): WidgetSnapshot {
  if (!application) return EMPTY_WIDGET_SNAPSHOT;
  const estimatedRank = application.waitAdvance ? Math.max(1, application.rank - application.waitAdvance) : undefined;
  const estimate = estimateWait(application.publicWaitHistory, estimatedRank ?? application.rank, application.history, application.publicMoveOutCount);
  const short = shortWaitEstimate(estimate);
  return {
    complexName: application.complexName || application.title,
    rank: `${application.rank}번`,
    estimate: short ? `내 차례까지 ${short}` : '순번을 기록하면 예상 시기를 알려드려요',
    detail: typeof application.publicWaitCount === 'number' ? `공개 대기 ${application.publicWaitCount}명` : '',
  };
}
