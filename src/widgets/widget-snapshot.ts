import type { HousingApplication } from '@/data/storage';
import { estimateWait, shortWaitEstimate } from '@/services/wait-estimate';

/** 홈 화면 위젯에 보여줄 값. 위젯은 앱 데이터를 직접 못 읽어서 앱이 이 형태로 넘겨준다. */
export type WidgetSnapshot = {
  complexName: string;
  rank: string;
  estimate: string;
  detail: string;
  /** 잠금 화면 둘째 줄의 순번 옆 예상 시기(예: '약 4개월'). 없으면 빈 값. */
  shortEstimate?: string;
  /** 잠금 화면 셋째 줄 왼쪽·오른쪽(예: '대기 12명', '공가 3호'). 없으면 빈 값. */
  lockWait?: string;
  lockVacancy?: string;
  /** 홈 화면 위젯 오른쪽 숫자 칸 값(예: '7명', '3호', '12세대'). 없으면 빈 값. */
  waitValue?: string;
  vacancyValue?: string;
  moveOutValue?: string;
};

export const EMPTY_WIDGET_SNAPSHOT: WidgetSnapshot = {
  complexName: '신청 내역이 없어요',
  rank: '-',
  estimate: '앱에서 신청을 등록해 주세요',
  detail: '',
  shortEstimate: '',
  lockWait: '',
  lockVacancy: '',
  waitValue: '',
  vacancyValue: '',
  moveOutValue: '',
};

function vacancyTotal(application: HousingApplication) {
  return (application.vacancyBreakdown ?? []).reduce((total, item) => total + item.count, 0);
}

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
    shortEstimate: short ?? '',
    lockWait: typeof application.publicWaitCount === 'number' ? `대기 ${application.publicWaitCount}명` : '',
    lockVacancy: application.vacancyBreakdown?.length ? `공가 ${vacancyTotal(application)}호` : '',
    waitValue: typeof application.publicWaitCount === 'number' ? `${application.publicWaitCount}명` : '',
    vacancyValue: application.vacancyBreakdown?.length ? `${vacancyTotal(application)}호` : '',
    moveOutValue: typeof application.publicMoveOutCount === 'number' ? `${application.publicMoveOutCount}세대` : '',
  };
}
