import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAccountToken } from '@/services/account-auth';
import { storeAccountData } from '@/services/account-sync';

export type RankSnapshot = {
  rank: number;
  recordedAt: string;
};

export type PublicWaitBreakdown = {
  label: string;
  count: number;
  /** 최근 1년 퇴거 세대 수 */
  moveOut?: number;
};

export type WaitCountSnapshot = {
  count: number;
  recordedAt: string;
};

export type VacancyBreakdown = {
  label: string;
  count: number;
};

export type ComplexInfo = {
  lhName?: string;
  households?: number;
  moveInMonth?: string;
  heating?: string;
  phone?: string;
  address?: string;
  types: { type: string; area?: number; households?: number; latestNotice?: string; latestSupply?: number; planKey?: string }[];
  /** 단지조감도·배치도 등. sn으로 실제 이미지 주소를 받아 온다. */
  images?: { sn: string; label: string }[];
  notices: { title: string; announcedAt: string; closedAt: string; status: string; url?: string }[];
};

export type HousingApplication = {
  id: string;
  title: string;
  type: string;
  area: string;
  rank: number;
  previousRank: number;
  color: string;
  initials: string;
  updatedAt: string;
  history: RankSnapshot[];
  complexName?: string;
  brtcCode?: string;
  signguCode?: string;
  suplyTy?: string;
  houseTy?: string;
  housingType?: string;
  publicWaitCount?: number;
  publicWaitBreakdown?: PublicWaitBreakdown[];
  // 내 주택형의 최근 1년 퇴거 세대 수. 1년에 몇 집이 비는지로 예상 시기를 계산한다.
  publicMoveOutCount?: number;
  publicWaitPreviousCount?: number;
  publicWaitUpdatedAt?: string;
  // 서버가 기록한 공개 대기인원 변화. 입주까지 예상 기간을 계산할 때 쓴다.
  publicWaitHistory?: WaitCountSnapshot[];
  // 순번을 기록한 뒤 공개 대기인원이 줄어든 누적 수. 예상 순번(rank - waitAdvance)을 계산할 때 쓴다.
  waitAdvance?: number;
  vacancyBreakdown?: VacancyBreakdown[];
  vacancyUpdatedAt?: string;
  vacancyStatus?: 'synced' | 'no_data' | 'no_match' | 'error';
  vacancyMessage?: string;
  /** 이름으로 못 찾거나 다른 단지가 잡힐 때 사용자가 공가현황용으로 직접 고른 LH 부동산맵 단지. */
  lhComplex?: { id: string; name: string };
  complexInfo?: ComplexInfo;
  syncStatus?: 'synced' | 'no_match' | 'error';
  syncMessage?: string;
};

export type ChecklistTask = {
  id: string;
  title: string;
  detail: string;
  done: boolean;
  /** 이 날까지 해야 하는 날짜(YYYY-MM-DD). 하루 전과 당일 오전 9시에 알린다. */
  dueDate?: string;
  /** 추천 항목에서 추가했다면 그 항목 ID. 같은 추천을 두 번 넣지 않게 한다. */
  templateId?: string;
};

export type AppNotification = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
};

export type UserProfile = {
  provider: 'kakao' | 'apple' | 'review';
  id: string;
  nickname: string;
  loggedInAt: string;
};

export type ScheduleKind = 'apply' | 'document' | 'contract' | 'move' | 'other';

export type ScheduleEvent = {
  id: string;
  title: string;
  kind: ScheduleKind;
  // YYYY-MM-DD. 접수 기간처럼 기간이 있으면 endDate까지.
  date: string;
  endDate?: string;
  noticeId?: string;
  url?: string;
};

export type NoticeAlertSettings = {
  enabled: boolean;
  regions: string[];
  supplyTypes: string[];
};

/** 신청하지 않았지만 대기인원·공가 변동 알림을 받으려고 지켜보는 단지. 공고 탭 대기현황에서 등록한다. */
export type WatchedComplex = {
  /** 대기현황 목록의 단지 ID(마이홈 단지 번호) */
  id: string;
  complexName: string;
  region: string;
  brtcCode: string;
  supplyType: string;
  district: string;
  totalWait: number;
  previousWait?: number;
  checkedAt?: string;
};

export type AppData = {
  applications: HousingApplication[];
  watchedComplexes?: WatchedComplex[];
  /** 위젯에 보여줄 신청 ID. 없거나 지운 신청이면 첫 번째 신청을 보여준다. */
  widgetApplicationId?: string;
  tasks: ChecklistTask[];
  notifications: AppNotification[];
  pushToken?: string;
  profileName?: string;
  profile?: UserProfile;
  noticeAlert?: NoticeAlertSettings;
  events?: ScheduleEvent[];
  /** 삭제한 신청 ID. 다른 기기와 합칠 때 삭제한 내역이 되살아나지 않게 한다. */
  deletedApplicationIds?: string[];
};

const STORAGE_KEY = '@housing-tracker/app-data-v1';
const profileListeners = new Set<(profile?: UserProfile) => void>();
const dataListeners = new Set<(data: AppData) => void>();
let accountSaveQueue: Promise<void> = Promise.resolve();
// 서버의 계정 데이터를 한 번이라도 받아 합친 뒤에만 이 기기 데이터를 서버에 올린다.
// 받기 전에 올리면, 로그인 직후 토큰을 못 읽은 기기가 빈 데이터로 다른 기기의 내역을 덮어쓸 수 있다.
let accountReady = false;

export function markAccountReady() {
  accountReady = true;
}

export function isAccountReady() {
  return accountReady;
}

function mergeById<T extends { id: string }>(remote: T[] = [], local: T[] = []) {
  const ids = new Set(remote.map((item) => item.id));
  return [...remote, ...local.filter((item) => !ids.has(item.id))];
}

/** 서버 데이터를 기준으로, 이 기기에만 있는 신청·할 일·알림·일정을 더한다. */
export function mergeAccountData(remote: AppData, local: AppData): AppData {
  const deletedApplicationIds = [...new Set([...(remote.deletedApplicationIds ?? []), ...(local.deletedApplicationIds ?? [])])].slice(-200);
  return {
    ...local,
    ...remote,
    applications: mergeById(remote.applications, local.applications).filter((item) => !deletedApplicationIds.includes(item.id)),
    tasks: mergeById(remote.tasks, local.tasks),
    notifications: mergeById(remote.notifications, local.notifications),
    events: mergeById(remote.events, local.events),
    watchedComplexes: mergeById(remote.watchedComplexes ?? [], local.watchedComplexes ?? []),
    deletedApplicationIds,
    noticeAlert: remote.noticeAlert ?? local.noticeAlert,
    pushToken: local.pushToken ?? remote.pushToken,
  };
}

export function subscribeToProfile(listener: (profile?: UserProfile) => void) {
  profileListeners.add(listener);
  return () => { profileListeners.delete(listener); };
}

// 화면마다 AppData 사본을 들고 있으므로, 한 화면에서 저장하면 다른 화면도 최신 값으로 맞춘다.
export function subscribeToAppData(listener: (data: AppData) => void) {
  dataListeners.add(listener);
  return () => { dataListeners.delete(listener); };
}

// 신청 등록에서 고를 수 있는 공급유형. 마이홈 대기현황의 공급유형 이름과 맞춘다.
export const SUPPLY_TYPES = ['국민임대', '영구임대', '행복주택', '통합공공임대', '10년임대', '50년임대', '매입임대', '전세임대', '장기전세'];

/**
 * 신청 카드에 보여줄 '공급유형 · 주택형'. 예전 버전은 공급유형을 모르면 '행복주택 · 미등록 면적'으로 저장해서,
 * 저장된 type 대신 지금 값(suplyTy, housingType)으로 만든다.
 */
export function applicationTypeLabel(application: Pick<HousingApplication, 'suplyTy' | 'housingType'>) {
  const supplyType = application.suplyTy?.trim() || '공급유형 미등록';
  const housingType = application.housingType?.trim();
  return housingType ? `${supplyType} · ${housingType.endsWith('형') ? housingType : `${housingType}형`}` : supplyType;
}

export const defaultAppData: AppData = {
  applications: [],
  tasks: [],
  notifications: [],
};

const LEGACY_DEMO_APPLICATION_IDS = new Set(['magok', 'samseong', 'wirye']);
const LEGACY_DEMO_TASK_IDS = new Set(['resident-doc', 'deposit-plan', 'notice-check']);
const LEGACY_DEMO_NOTIFICATION_IDS = new Set(['welcome', 'magok-rank']);

export async function loadAppData(): Promise<AppData> {
  try {
    const stored = await AsyncStorage.getItem(STORAGE_KEY);
    if (!stored) return defaultAppData;
    const parsed = JSON.parse(stored) as Partial<AppData>;
    const applications = (parsed.applications ?? []).filter((application) => !LEGACY_DEMO_APPLICATION_IDS.has(application.id));
    return {
      applications,
      tasks: (parsed.tasks ?? []).filter((task) => !LEGACY_DEMO_TASK_IDS.has(task.id)),
      notifications: (parsed.notifications ?? []).filter((notification) => !LEGACY_DEMO_NOTIFICATION_IDS.has(notification.id)),
      pushToken: parsed.pushToken,
      profileName: parsed.profileName,
      profile: parsed.profile,
      noticeAlert: parsed.noticeAlert,
      events: parsed.events ?? [],
      watchedComplexes: parsed.watchedComplexes ?? [],
      widgetApplicationId: parsed.widgetApplicationId,
    };
  } catch {
    return defaultAppData;
  }
}

export async function saveAppData(data: AppData) {
  await saveLocalAppData(data);
  if (!data.profile) accountReady = false;
  if (data.profile && accountReady) {
    const profile = data.profile;
    accountSaveQueue = accountSaveQueue.catch(() => undefined).then(async () => {
      await storeAccountData(await getAccountToken(profile), data);
    });
    await accountSaveQueue.catch(() => {
      // Keep local edits if the server is temporarily unreachable. They can sync
      // again on the next save or when the account is opened on this device.
    });
  }
}

export async function saveLocalAppData(data: AppData) {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  profileListeners.forEach((listener) => listener(data.profile));
  dataListeners.forEach((listener) => listener(data));
}

export function makeNotification(title: string, body: string): AppNotification {
  return { id: `notification-${Date.now()}`, title, body, createdAt: new Date().toISOString(), read: false };
}
