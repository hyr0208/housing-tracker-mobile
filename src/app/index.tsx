import { useEffect, useMemo, useRef, useState } from 'react';
import { TabScreen } from '@/components/tab-screen';
import {
  AppState,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { openAfterSheetCloses, SheetModal } from '@/components/sheet-modal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import { useRouter } from 'expo-router';
import {
  defaultAppData,
  loadAppData,
  subscribeToAppData,
  makeNotification,
  isAccountReady,
  markAccountReady,
  applicationTypeLabel,
  mergeAccountData,
  saveAppData,
  saveLocalAppData,
  SUPPLY_TYPES,
  type AppData,
  type AppNotification,
  type ChecklistTask,
  type HousingApplication,
  type RankSnapshot,
  type UserProfile,
} from '@/data/storage';
import { AddTaskSheet } from '@/components/add-task-sheet';
import { ChecklistSuggestSheet } from '@/components/checklist-suggest-sheet';
import type { ChecklistTemplateItem } from '@/data/checklist-templates';
import { tipOfWeek, type TipAction } from '@/data/home-tips';
import { AddEventSheet } from '@/components/add-event-sheet';
import { formatDday, formatEventDate, formatTaskDue, kindLabel, syncRankReminder, syncScheduleReminders, syncTaskReminders, upcomingEvents } from '@/services/schedule';
import { TrendChart } from '@/components/trend-chart';
import { RankHistorySheet } from '@/components/rank-history-sheet';
import { ComplexInfoPanel } from '@/components/complex-info';
import { syncPublicWait } from '@/services/public-sync';
import { estimateWait, formatWaitEstimate, shortWaitEstimate } from '@/services/wait-estimate';
import { LhComplexPicker } from '@/components/lh-complex-picker';
import { checkStoreUpdate } from '@/services/app-update';
import { markReviewAsked, openStoreReview, shareApp, shouldAskReview } from '@/services/growth';
import { syncWidgets } from '@/widgets/sync-widgets';
import { buildWidgetSnapshot } from '@/widgets/widget-snapshot';
import { resolveComplex, searchComplexes, type ComplexSearchResult } from '@/services/complex-search';
import { fetchLhVacancyStatus } from '@/services/lh-vacancy';
import { prepareNotifications } from '@/services/notifications';
import { loginWithKakao } from '@/services/kakao-auth';
import { isAppleSignInAvailable, loginWithApple } from '@/services/apple-auth';
import { loginWithReviewAccount } from '@/services/review-auth';
import { clearAccountSession, getAccountToken, unlinkAccount } from '@/services/account-auth';
import * as AppleAuthentication from 'expo-apple-authentication';
import { deleteAccountData, fetchAccountData } from '@/services/account-sync';
import * as Notifications from 'expo-notifications';
import { useSheetBottomInset } from '@/hooks/use-sheet-bottom-inset';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

const LH_APPLY_URL = 'https://apply.lh.or.kr';

type PushTarget = { screen: 'notices' } | { screen: 'home'; sheet: 'waiting' | 'vacancy'; complexTitle: string } | { screen: 'home' };

// 서버 푸시 제목으로 눌렀을 때 열 화면을 정한다. (서버가 따로 화면 정보를 보내지 않아서 제목 형식에 맞춘다.)
function pushTargetOf(push: Notifications.Notification): PushTarget {
  const data = push.request.content.data as { screen?: string } | undefined;
  const title = push.request.content.title ?? '';
  if (data?.screen === 'notices' || title.startsWith('새 모집공고')) return { screen: 'notices' };
  if (title.endsWith('대기현황 변동')) return { screen: 'home', sheet: 'waiting', complexTitle: title.replace(/\s*대기현황 변동$/, '') };
  if (title.endsWith('공가현황 변동')) return { screen: 'home', sheet: 'vacancy', complexTitle: title.replace(/\s*공가현황 변동$/, '') };
  return { screen: 'home' };
}

function toPushNotification(push: Notifications.Notification): AppNotification {
  // iOS는 받은 시각을 초 단위로 줄 때가 있어 밀리초로 맞춘다. 그대로 쓰면 1970년 날짜가 된다.
  const receivedAt = push.date < 1e12 ? push.date * 1000 : push.date;
  return {
    id: `push-${push.request.identifier}`,
    title: push.request.content.title ?? '',
    body: push.request.content.body ?? '',
    createdAt: new Date(receivedAt).toISOString(),
    read: false,
  };
}

// 홈 인사말을 시간대에 맞춘다. 아침 5~11시, 오후 11~17시, 저녁 17~22시, 그 외는 밤.
// 예전 Apple 로그인은 이름을 못 받으면 'Apple 사용자'로 저장해서, 이름이 없는 것으로 본다.
function displayName(name?: string) {
  const value = name?.trim() ?? '';
  return value === 'Apple 사용자' ? '' : value;
}

// 신청 등록 검색에서 찾은 모집공고가 지금 어느 단계인지. 날짜는 'YYYY-MM-DD'.
function noticeStage({ applyBegin, applyEnd }: ComplexSearchResult) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (applyBegin && today < applyBegin) return '접수 예정';
  if (applyEnd && today > applyEnd) return '접수 마감 · 발표 전';
  return '접수 중';
}

// 처음 쓰는 사람이 무엇부터 할지 알 수 있게 빈 홈에 보여주는 3단계.
const ONBOARDING_STEPS = [
  { title: '단지 검색', body: '지역과 단지명으로 신청한 단지나 공고를 찾아요.' },
  { title: '예비순번 입력', body: '지금 순번을 적어 두면 내 차례 예상 시기를 계산해요.' },
  { title: '알림 받기', body: '대기인원이나 공가, 새 공고가 바뀌면 알려드려요.' },
];

function greetingFor(hour: number) {
  if (hour >= 5 && hour < 11) return '좋은 아침이에요';
  if (hour >= 11 && hour < 17) return '좋은 오후예요';
  if (hour >= 17 && hour < 22) return '편안한 저녁이에요';
  return '오늘도 수고했어요';
}

// 알림 시각을 "5분 전", "어제 오후 3:20", "11월 9일 오후 3:20"처럼 보여준다.
// 예전 알림은 시각 대신 "방금 전"이나 만든 때의 날짜 글자를 저장해 두었으므로, 알 수 있으면 ID의 시각을 쓰고 아니면 그대로 보여준다.
function formatNotificationTime(item: AppNotification, now = new Date()) {
  const fromId = /^notification-(\d{13})$/.exec(item.id)?.[1];
  const date = /^\d{4}-\d{2}-\d{2}T/.test(item.createdAt) ? new Date(item.createdAt) : fromId ? new Date(Number(fromId)) : undefined;
  if (!date || Number.isNaN(date.getTime())) return item.createdAt;
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60000);
  if (minutes < 1) return '방금 전';
  if (minutes < 60) return `${minutes}분 전`;
  const hour = date.getHours();
  const time = `${hour < 12 ? '오전' : '오후'} ${hour % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')}`;
  const dayDiff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86400000);
  if (dayDiff === 0) return `오늘 ${time}`;
  if (dayDiff === 1) return `어제 ${time}`;
  const year = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}년 `;
  return `${year}${date.getMonth() + 1}월 ${date.getDate()}일 ${time}`;
}

const COLORS = {
  ink: '#243b34',
  muted: '#8c9c94',
  line: '#e4ece7',
  green: '#3b987b',
  greenDark: '#286f5b',
  greenSoft: '#e1f2ea',
  canvas: '#f4f7f3',
  white: '#ffffff',
};

type DialogState = {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  tone?: 'success' | 'error' | 'info';
  onConfirm?: () => void;
};

type StatusSheet = 'waiting' | 'vacancy' | 'complex' | null;

function Chevron({ direction = 'right' }: { direction?: 'right' | 'down' }) {
  return <Text style={direction === 'down' ? styles.chevronDown : styles.chevron}>›</Text>;
}

function HomeIllustration() {
  return (
    <View style={styles.illustration} pointerEvents="none">
      <View style={styles.sun} />
      <View style={styles.backHill} />
      <View style={styles.frontHill} />
      <View style={styles.house}>
        <View style={styles.roof} />
        <View style={styles.houseBody}>
          <View style={styles.window} />
          <View style={styles.door} />
        </View>
      </View>
      <View style={[styles.tree, { right: 31, bottom: 62 }]} />
      <View style={[styles.tree, { right: 59, bottom: 49, transform: [{ scale: 0.7 }] }]} />
      <View style={[styles.cloud, { right: 8, top: 52 }]} />
    </View>
  );
}

function formatHousingType(label?: string) {
  if (!label) return '공개 대기인원';
  return label.endsWith('형') ? label : `${label}형`;
}

// '충청북도 흥덕구'처럼 마이홈의 정식 시도 이름도 '충북'처럼 짧은 이름도 받는다.
function getBrtcCode(area = '') {
  const value = area.trim()
    .replace(/^충청북도/, '충북').replace(/^충청남도/, '충남').replace(/^전라북도|^전북특별자치도/, '전북').replace(/^전라남도/, '전남')
    .replace(/^경상북도/, '경북').replace(/^경상남도/, '경남');
  return value.startsWith('서울') ? '11' : value.startsWith('부산') ? '26' : value.startsWith('대구') ? '27' : value.startsWith('인천') ? '28' : value.startsWith('광주') ? '29' : value.startsWith('대전') ? '30' : value.startsWith('울산') ? '31' : value.startsWith('세종') ? '36' : value.startsWith('경기') ? '41' : value.startsWith('강원') ? '51' : value.startsWith('충북') ? '43' : value.startsWith('충남') ? '44' : value.startsWith('전북') ? '52' : value.startsWith('전남') ? '46' : value.startsWith('경북') ? '47' : value.startsWith('경남') ? '48' : value.startsWith('제주') ? '50' : undefined;
}

function CustomDialog({ dialog, onDismiss }: { dialog: DialogState; onDismiss: () => void }) {
  return (
    <View style={styles.dialogCard}>
      <View style={[styles.dialogIcon, dialog.tone === 'error' && styles.dialogIconError, dialog.tone === 'success' && styles.dialogIconSuccess]}>
        <Text style={styles.dialogIconText}>{dialog.tone === 'error' ? '!' : dialog.tone === 'success' ? '✓' : 'i'}</Text>
      </View>
      <Text style={styles.dialogTitle}>{dialog.title}</Text>
      <Text style={styles.dialogMessage}>{dialog.message}</Text>
      <View style={styles.dialogActions}>
        {dialog.cancelLabel && <Pressable style={styles.dialogCancelButton} onPress={onDismiss}><Text style={styles.dialogCancelText}>{dialog.cancelLabel}</Text></Pressable>}
        <Pressable style={[styles.dialogConfirmButton, dialog.destructive && styles.dialogConfirmDanger]} onPress={() => { const action = dialog.onConfirm; onDismiss(); action?.(); }}><Text style={styles.dialogConfirmText}>{dialog.confirmLabel || '확인'}</Text></Pressable>
      </View>
    </View>
  );
}

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const sheetInset = useSheetBottomInset();
  const router = useRouter();
  const [data, setData] = useState<AppData>(defaultAppData);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const handledPushRef = useRef<string | undefined>(undefined);
  const kakaoAttemptRef = useRef(0);
  const [isReady, setIsReady] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingApplicationId, setEditingApplicationId] = useState<string | undefined>();
  const [isRankOpen, setIsRankOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  // 체크리스트 탭과 같은 방식: 추천에서 고르면 추가 시트에 채우고, 길게 누르면 수정한다.
  const [isSuggestOpen, setIsSuggestOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<ChecklistTask>();
  const [pickedTemplate, setPickedTemplate] = useState<ChecklistTemplateItem>();
  const [isAddEventOpen, setIsAddEventOpen] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [isNotificationOpen, setIsNotificationOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [statusSheet, setStatusSheet] = useState<StatusSheet>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftRank, setDraftRank] = useState('');
  const [draftComplexName, setDraftComplexName] = useState('');
  const [draftArea, setDraftArea] = useState('');
  const [draftHousingType, setDraftHousingType] = useState('');
  const [draftSuplyTy, setDraftSuplyTy] = useState('');
  const [draftSearchKeyword, setDraftSearchKeyword] = useState('');
  const [searchResults, setSearchResults] = useState<ComplexSearchResult[]>([]);
  const [selectedComplex, setSelectedComplex] = useState<ComplexSearchResult | undefined>();
  const [searchFeedback, setSearchFeedback] = useState('');
  const [isSearchFailed, setIsSearchFailed] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [accountSyncError, setAccountSyncError] = useState<string>();
  const searchAbortRef = useRef<AbortController | null>(null);
  const [draftProfileName, setDraftProfileName] = useState('');
  const [titleInputError, setTitleInputError] = useState(false);
  const [rankInputError, setRankInputError] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isVacancySyncing, setIsVacancySyncing] = useState(false);
  const [isKakaoLoading, setIsKakaoLoading] = useState(false);
  const [isReviewLoginOpen, setIsReviewLoginOpen] = useState(false);
  const [isReviewLoading, setIsReviewLoading] = useState(false);
  const [draftReviewId, setDraftReviewId] = useState('');
  const [draftReviewPassword, setDraftReviewPassword] = useState('');
  const [isAppleLoading, setIsAppleLoading] = useState(false);
  const [canUseAppleSignIn, setCanUseAppleSignIn] = useState(false);
  const pushTokenRef = useRef<string | undefined>(undefined);
  const kakaoNativeAppKey = process.env.EXPO_PUBLIC_KAKAO_NATIVE_APP_KEY || '';
  const applications = data.applications;
  const applicationsRef = useRef(applications);
  applicationsRef.current = applications;
  const tasks = data.tasks;
  const isLoggedIn = Boolean(data.profile);
  const selected = applications.find((item) => item.id === selectedId) ?? applications[0];
  const profileName = displayName(data.profileName);
  const completed = tasks.filter((task) => task.done).length;
  const progressPercent = tasks.length ? Math.round((completed / tasks.length) * 100) : 0;
  const rankChange = selected ? selected.previousRank - selected.rank : 0;
  // 개인 예비순번은 공개 API로 알 수 없어서, 대기인원이 줄어든 만큼 앞당겨졌다고 추정한다.
  const estimatedRank = selected?.waitAdvance ? Math.max(1, selected.rank - selected.waitAdvance) : undefined;
  const waitEstimate = selected ? estimateWait(selected.publicWaitHistory, estimatedRank ?? selected.rank, selected.history, selected.publicMoveOutCount) : undefined;
  const waitEstimateShort = waitEstimate ? shortWaitEstimate(waitEstimate) : undefined;
  const publicMaxWait = Math.max(1, ...(selected?.publicWaitBreakdown?.map((item) => item.count) ?? []));
  const upcoming = upcomingEvents(data.events);
  const vacancyTotalCount = selected?.vacancyBreakdown?.reduce((total, item) => total + item.count, 0) ?? 0;

  const showDialog = (title: string, message: string, options: Omit<DialogState, 'title' | 'message'> = {}) => {
    setDialog({ title, message, ...options });
  };

  useEffect(() => {
    loadAppData().then(async (localData) => {
      let stored = localData;
      if (localData.profile) {
        try {
          const token = await getAccountToken(localData.profile);
          const remoteData = await fetchAccountData(token);
          markAccountReady();
          if (remoteData) {
            const merged = mergeAccountData(remoteData, localData);
            stored = { ...merged, profile: localData.profile, profileName: remoteData.profileName || localData.profile.nickname };
            // 이 기기에만 있던 내역이 있으면 서버에도 올린다.
            if (merged.applications.length > remoteData.applications.length || (merged.events?.length ?? 0) > (remoteData.events?.length ?? 0) || merged.tasks.length > remoteData.tasks.length) void saveAppData(stored);
            else await saveLocalAppData(stored);
          } else {
            void saveAppData(localData);
          }
        } catch (error) {
          // 오프라인이면 이 기기 사본을 그대로 쓴다. 원인은 내 정보 화면에 보여준다.
          setAccountSyncError(error instanceof Error ? error.message : String(error));
        }
      }
      setData(stored);
      setSelectedId(stored.applications[0]?.id);
      setIsReady(true);
    });
  }, []);

  useEffect(() => subscribeToAppData(setData), []);

  // 일정이 바뀌거나(다른 기기에서 동기화된 경우 포함) 앱을 열 때마다 이 기기의 일정 알림을 다시 예약한다.
  const eventsKey = JSON.stringify(data.events ?? []);
  useEffect(() => {
    if (!isReady) return;
    void syncScheduleReminders(JSON.parse(eventsKey)).catch(() => undefined);
  }, [isReady, eventsKey]);

  // 체크리스트 마감일 알림도 같은 방식으로 다시 예약한다. 마감일·완료 여부만 비교해 체크할 때마다 다시 예약하지 않게 한다.
  const taskDueKey = JSON.stringify(data.tasks.filter((task) => task.dueDate && !task.done).map(({ id, title, dueDate }) => ({ id, title, dueDate })));
  useEffect(() => {
    if (!isReady) return;
    void syncTaskReminders(JSON.parse(taskDueKey)).catch(() => undefined);
  }, [isReady, taskDueKey]);

  // 스토어에 새 버전이 나왔으면 한 번 알려준다. 시작 화면이 끝난 뒤에 뜨도록 잠깐 기다린다.
  useEffect(() => {
    if (!isReady) return;
    const timer = setTimeout(() => {
      void checkStoreUpdate().then((update) => {
        if (!update) return;
        showDialog('새 버전이 나왔어요', `${update.notes ? `${update.notes}\n` : ''}스토어에서 ${update.version} 버전으로 업데이트해 주세요.`, {
          tone: 'info',
          confirmLabel: '업데이트',
          cancelLabel: '나중에',
          onConfirm: () => void Linking.openURL(update.url),
        });
      }).catch(() => undefined);
    }, 2500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady]);

  // 홈 화면 위젯에 홈 카드와 같은 값(첫 신청의 순번·예상 시기)을 넘긴다. 값이 바뀔 때만 다시 그린다.
  // 수정 화면에서 '위젯에 이 신청 보여주기'를 고른 신청을, 없으면 첫 번째 신청을 위젯에 보여준다.
  const widgetApplication = data.applications.find((item) => item.id === data.widgetApplicationId) ?? data.applications[0];
  const widgetSnapshotKey = JSON.stringify(buildWidgetSnapshot(widgetApplication));
  useEffect(() => {
    if (!isReady) return;
    void syncWidgets(JSON.parse(widgetSnapshotKey)).catch(() => undefined);
  }, [isReady, widgetSnapshotKey]);

  // 단지명을 직접 입력해서 지역 코드가 없는 신청은 전국 검색으로 공식 단지를 찾아 지역·단지명을 채운다.
  // 그래야 대기현황·공가현황을 조회할 수 있다. 같은 신청은 앱을 켤 때마다 한 번만 시도한다.
  const triedResolveRef = useRef(new Set<string>());
  const unresolvedKey = data.applications.filter((item) => !item.brtcCode && item.complexName).map((item) => item.id).join(',');
  useEffect(() => {
    if (!isReady || !unresolvedKey) return;
    for (const application of data.applications) {
      if (application.brtcCode || !application.complexName || triedResolveRef.current.has(application.id)) continue;
      triedResolveRef.current.add(application.id);
      void resolveComplex(application.complexName, application.suplyTy).then((match) => {
        if (!match) return;
        setData((current) => {
          const next = {
            ...current,
            applications: current.applications.map((item) => item.id === application.id && !item.brtcCode ? {
              ...item,
              brtcCode: match.brtcCode,
              complexName: match.complexName,
              area: !item.area || item.area === '지역 미등록' ? match.area : item.area,
              suplyTy: item.suplyTy || match.suplyTy,
              houseTy: item.houseTy || match.houseTy,
            } : item),
          };
          void saveAppData(next);
          return next;
        });
      }).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, unresolvedKey]);

  // 마지막 순번 기록일이 바뀔 때만 '순번 확인' 알림을 다시 예약한다.
  const lastRankKey = data.applications.flatMap((application) => application.history.map((snapshot) => snapshot.recordedAt)).sort().pop() ?? '';
  useEffect(() => {
    if (!isReady) return;
    void syncRankReminder(data.applications).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, lastRankKey]);

  // 서버가 보낸 푸시(대기·공가 변동)는 앱 밖에서 도착하므로, 받거나 알림 트레이에 남아 있는 것을 알림 센터에 옮겨 담는다.
  useEffect(() => {
    if (!isReady) return;
    const recordPushes = (pushes: Notifications.Notification[]) => {
      setData((current) => {
        const known = new Set(current.notifications.map((item) => item.id));
        const added = pushes
          .filter((push) => !push.request.content.data?.inApp && push.request.content.title)
          .map((push) => toPushNotification(push))
          .filter((item) => !known.has(item.id));
        if (added.length === 0) return current;
        const next = { ...current, notifications: [...added, ...current.notifications] };
        void saveAppData(next);
        return next;
      });
    };
    const collectPresented = () => { Notifications.getPresentedNotificationsAsync().then(recordPushes).catch(() => undefined); };
    // 알림을 눌러 들어오면 그 알림에 맞는 화면을 연다.
    const openPush = (push: Notifications.Notification) => {
      if (handledPushRef.current === push.request.identifier) return;
      handledPushRef.current = push.request.identifier;
      // 다음에 앱을 켤 때 같은 알림으로 다시 이동하지 않게 지운다.
      Notifications.clearLastNotificationResponse();
      // 한 달마다 오는 '순번 확인' 알림은 첫 신청의 순번 기록 창을 바로 연다.
      if (push.request.identifier.startsWith('rank-check-')) {
        const application = applicationsRef.current[0];
        if (application) {
          setSelectedId(application.id);
          setDraftRank(String(application.rank));
          setIsRankOpen(true);
        }
        return;
      }
      const target = pushTargetOf(push);
      if (target.screen === 'notices') {
        router.navigate('/notices');
        return;
      }
      if ('sheet' in target) {
        const application = applicationsRef.current.find((item) => item.complexName && target.complexTitle.startsWith(item.complexName))
          ?? applicationsRef.current.find((item) => target.complexTitle.startsWith(item.title));
        if (application) {
          setSelectedId(application.id);
          setStatusSheet(target.sheet);
        }
      }
    };
    const lastResponse = Notifications.getLastNotificationResponse();
    if (lastResponse) {
      recordPushes([lastResponse.notification]);
      openPush(lastResponse.notification);
    }
    collectPresented();
    const received = Notifications.addNotificationReceivedListener((push) => recordPushes([push]));
    const responded = Notifications.addNotificationResponseReceivedListener((response) => {
      recordPushes([response.notification]);
      openPush(response.notification);
    });
    const appState = AppState.addEventListener('change', (state) => { if (state === 'active') collectPresented(); });
    return () => { received.remove(); responded.remove(); appState.remove(); };
  }, [isReady]);

  useEffect(() => {
    isAppleSignInAvailable().then(setCanUseAppleSignIn).catch(() => setCanUseAppleSignIn(false));
  }, []);

  useEffect(() => {
    if (!isReady) return;
    let active = true;
    prepareNotifications().then((token) => {
      if (!active || !token) return;
      pushTokenRef.current = token;
      setData((current) => {
        if (current.pushToken === token) return current;
        const next = { ...current, pushToken: token };
        void saveAppData(next);
        return next;
      });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [isReady]);

  // 로그인 후 서버에 저장된 계정 데이터가 있으면 불러오고, 없으면 지금 기기 데이터를 계정에 저장한다.
  // 계정에 한 번도 저장되지 않은 내역(예전 버전에서 동기화가 안 됐던 경우)은 로그아웃해도 남겨 두고, 다시 로그인하면 계정에 합친다.
  const saveProfileName = () => {
    const name = draftProfileName.trim();
    if (!name) return;
    updateData({ ...data, profileName: name, profile: data.profile ? { ...data.profile, nickname: name } : undefined });
    setIsProfileOpen(false);
  };

  const logout = () => {
    const keepLocal = !isAccountReady();
    if (data.profile) void clearAccountSession(data.profile).catch(() => undefined);
    updateData(keepLocal ? { ...data, profile: undefined, profileName: undefined } : defaultAppData);
    if (!keepLocal) setSelectedId(undefined);
    setIsProfileOpen(false);
  };

  const completeLogin = async (accountProfile: UserProfile) => {
    let accountData = data;
    let synced = false;
    // 로그인 직후에는 SDK에 토큰이 늦게 저장되는 경우가 있어 한 번 더 시도한다.
    for (let attempt = 0; attempt < 2 && !synced; attempt += 1) {
      try {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 800));
        const remoteData = await fetchAccountData(await getAccountToken(accountProfile));
        if (remoteData) accountData = mergeAccountData(remoteData, data);
        synced = true;
        markAccountReady();
      } catch {
        // 서버 내용을 못 받았으면 이 기기 데이터만 쓰고, 서버에는 올리지 않는다(다음 실행 때 다시 합친다).
      }
    }
    const nickname = displayName(accountData.profileName) || accountProfile.nickname;
    const next = { ...accountData, profile: { ...accountProfile, nickname }, profileName: nickname };
    updateData(next);
    setSelectedId(next.applications[0]?.id);
    setDraftProfileName(nickname);
    const welcome = nickname ? `${nickname}님, 환영해요.` : '환영해요. 내 정보에서 홈에서 부를 이름을 정할 수 있어요.';
    showDialog('로그인 완료', synced ? welcome : `${welcome} 계정에 저장된 내역은 잠시 후 앱을 다시 열면 불러올게요.`, { tone: 'success' });
  };

  const handleAppleLogin = async () => {
    setIsAppleLoading(true);
    try {
      const profile = await loginWithApple();
      if (!profile) return;
      await completeLogin({ provider: 'apple', id: profile.id, nickname: profile.nickname, loggedInAt: new Date().toISOString() });
    } catch (error) {
      showDialog('Apple 로그인 실패', error instanceof Error ? error.message : '로그인 중 오류가 발생했어요.', { tone: 'error' });
    } finally {
      setIsAppleLoading(false);
    }
  };

  const handleReviewLogin = async () => {
    setIsReviewLoading(true);
    try {
      const profile = await loginWithReviewAccount(draftReviewId, draftReviewPassword);
      setDraftReviewPassword('');
      setIsReviewLoginOpen(false);
      await completeLogin({ provider: 'review', id: profile.id, nickname: profile.nickname, loggedInAt: new Date().toISOString() });
    } catch (error) {
      showDialog('로그인 실패', error instanceof Error ? error.message : '로그인 중 오류가 발생했어요.', { tone: 'error' });
    } finally {
      setIsReviewLoading(false);
    }
  };

  const handleKakaoLogin = async () => {
    if (!kakaoNativeAppKey) {
      showDialog('카카오 키가 필요해요', '.env에 EXPO_PUBLIC_KAKAO_NATIVE_APP_KEY를 입력해주세요.', { tone: 'info' });
      return;
    }
    const attempt = ++kakaoAttemptRef.current;
    setIsKakaoLoading(true);
    try {
      const profile = await loginWithKakao();
      // 다시 시도해서 새 로그인이 시작됐으면 늦게 끝난 예전 시도는 무시한다.
      if (attempt !== kakaoAttemptRef.current) return;
      await completeLogin({ provider: 'kakao', id: profile.id, nickname: profile.nickname, loggedInAt: new Date().toISOString() });
    } catch (error) {
      if (attempt !== kakaoAttemptRef.current) return;
      showDialog('카카오 로그인 실패', error instanceof Error ? error.message : '로그인 중 오류가 발생했어요.', { tone: 'error' });
    } finally {
      if (attempt === kakaoAttemptRef.current) setIsKakaoLoading(false);
    }
  };

  // 안드로이드에서 카카오 로그인 창을 닫고 돌아오면 SDK가 끝나지 않고 멈춰 있을 수 있다.
  // 앱으로 돌아온 뒤 8초가 지나도 진행 중이면 버튼을 다시 누를 수 있게 풀어 준다.
  useEffect(() => {
    if (!isKakaoLoading) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      // 진행 중인 로그인은 그대로 두고(늦게라도 성공하면 반영) 버튼만 다시 누를 수 있게 한다.
      timer = setTimeout(() => setIsKakaoLoading(false), 8000);
    });
    return () => { subscription.remove(); if (timer) clearTimeout(timer); };
  }, [isKakaoLoading]);

  const deleteAccount = () => {
    showDialog('계정을 삭제할까요?', '서버에 저장된 신청 내역·체크리스트·알림 설정과 이 기기의 데이터가 모두 삭제되고, 로그인 연결도 해제돼요. 삭제한 정보는 되돌릴 수 없어요.', {
      tone: 'error',
      cancelLabel: '취소',
      confirmLabel: '계정 삭제',
      destructive: true,
      onConfirm: () => void (async () => {
        setIsDeletingAccount(true);
        try {
          const profile = data.profile;
          if (!profile) return;
          await deleteAccountData(await getAccountToken(profile));
          // 서버 데이터는 이미 지웠으므로, 로그인 연결 정리가 실패해도 기기 정리는 계속한다.
          await unlinkAccount(profile).catch(() => undefined);
          updateData(defaultAppData);
          setSelectedId(undefined);
          setIsProfileOpen(false);
          showDialog('계정을 삭제했어요', '그동안 이용해주셔서 감사해요.', { tone: 'success' });
        } catch (error) {
          showDialog('계정 삭제 실패', error instanceof Error ? error.message : '잠시 후 다시 시도해주세요.', { tone: 'error' });
        } finally {
          setIsDeletingAccount(false);
        }
      })(),
    });
  };

  const weekday = useMemo(() => {
    const date = new Date();
    return new Intl.DateTimeFormat('ko-KR', { weekday: 'long', month: 'long', day: 'numeric' }).format(date);
  }, []);

  const updateData = (next: AppData) => {
    setData(next);
    void saveAppData(next);
  };

  const runPublicSync = async (application: HousingApplication, token = pushTokenRef.current, showFailureAlert = false) => {
    setIsSyncing(true);
    const result = await syncPublicWait(application, token);
    setIsSyncing(false);
    if (!result) return;

    if (showFailureAlert && (result.status === 'error' || result.status === 'no_match')) {
      showDialog(result.status === 'no_match' ? '단지를 찾지 못했어요' : '공개 대기현황 조회 실패', result.message || '잠시 후 다시 확인해주세요.', { tone: 'error' });
    }

    let changeNotification: AppNotification | undefined;
    if (result.changed && typeof result.publicWaitCount === 'number' && typeof result.previousWaitCount === 'number') {
      const housingTypeText = formatHousingType(application.housingType || result.matched?.drwtUnit || result.matched?.styleNm);
      const title = `${application.complexName} ${housingTypeText} 대기현황 변동`;
      const decrease = result.previousWaitCount - result.publicWaitCount;
      const body = decrease > 0
        ? `${housingTypeText} 대기인원이 ${result.previousWaitCount}명 → ${result.publicWaitCount}명으로 줄었어요. 내 순번도 최대 ${decrease}칸 앞당겨졌을 수 있어요.`
        : `${housingTypeText} 대기인원이 ${result.previousWaitCount}명 → ${result.publicWaitCount}명으로 변경됐어요.`;
      changeNotification = makeNotification(title, body);
      try {
        const permissions = await Notifications.getPermissionsAsync();
        if (permissions.status !== 'granted') await Notifications.requestPermissionsAsync();
        await Notifications.scheduleNotificationAsync({ content: { title, body, sound: 'default', data: { inApp: true } }, trigger: null });
      } catch {
        // 알림 권한이 없어도 앱 안의 알림 센터에는 기록합니다.
      }
    }
    setData((current) => {
      const next = {
        ...current,
        applications: current.applications.map((item) => item.id === application.id ? {
          ...item,
          waitAdvance: (item.waitAdvance ?? 0) + (typeof item.publicWaitCount === 'number' && typeof result.publicWaitCount === 'number' ? Math.max(0, item.publicWaitCount - result.publicWaitCount) : 0),
          syncStatus: result.status,
          publicWaitCount: result.publicWaitCount,
          publicWaitBreakdown: result.publicWaitBreakdown,
          publicMoveOutCount: result.publicMoveOutCount,
          publicWaitHistory: result.publicWaitHistory ?? item.publicWaitHistory,
          publicWaitPreviousCount: result.previousWaitCount,
          publicWaitUpdatedAt: result.checkedAt,
          syncMessage: result.message,
          updatedAt: '방금 전',
        } : item),
        notifications: changeNotification ? [changeNotification, ...current.notifications] : current.notifications,
      };
      void saveAppData(next);
      return next;
    });
  };

  // 공가현황용 LH 단지를 직접 고르거나(자동 매칭이 틀릴 때) 다시 자동으로 찾게 되돌린다.
  const chooseLhComplex = (lhComplex: HousingApplication['lhComplex']) => {
    if (!selected) return;
    const updated = { ...selected, lhComplex };
    setData((current) => {
      const next = { ...current, applications: current.applications.map((item) => item.id === selected.id ? { ...item, lhComplex } : item) };
      void saveAppData(next);
      return next;
    });
    void runVacancySync(updated);
  };

  const runVacancySync = async (application: HousingApplication) => {
    setIsVacancySyncing(true);
    try {
      const result = await fetchLhVacancyStatus(application);
      setData((current) => {
        const next = {
          ...current,
          applications: current.applications.map((item) => item.id === application.id ? {
            ...item,
            vacancyBreakdown: result.rows,
            vacancyUpdatedAt: result.checkedAt || new Date().toISOString(),
            vacancyStatus: result.status,
            vacancyMessage: result.message,
            // 단지 정보는 같은 LH 팝업에서 읽어오므로 공가현황과 함께 갱신한다. 못 읽었으면 이전 정보를 둔다.
            // 단지를 못 찾았으면 예전에 잘못 매칭된 단지 정보가 남지 않게 지운다.
            complexInfo: result.status === 'no_match' ? undefined : result.complexInfo ? { ...result.complexInfo, lhName: result.complexName } : item.complexInfo,
          } : item),
        };
        void saveAppData(next);
        return next;
      });
    } catch (error) {
      setData((current) => {
        const next = {
          ...current,
          applications: current.applications.map((item) => item.id === application.id ? {
            ...item,
            vacancyStatus: 'error' as const,
            vacancyMessage: error instanceof Error ? error.message : 'LH 공가 현황 조회에 실패했어요.',
          } : item),
        };
        void saveAppData(next);
        return next;
      });
    } finally {
      setIsVacancySyncing(false);
    }
  };

  useEffect(() => {
    if (isReady && isLoggedIn && selected) {
      void runPublicSync(selected);
      void runVacancySync(selected);
    }
  }, [isReady, isLoggedIn, selectedId]);

  const toggleTask = (id: string) => {
    updateData({ ...data, tasks: tasks.map((task) => task.id === id ? { ...task, done: !task.done } : task) });
  };

  const openAddApplication = () => {
    setEditingApplicationId(undefined);
    setDraftTitle('');
    setDraftRank('');
    setDraftComplexName('');
    setDraftArea('');
    setDraftHousingType('');
    setDraftSuplyTy('');
    setDraftSearchKeyword('');
    setSearchResults([]);
    setSelectedComplex(undefined);
    setSearchFeedback('');
    setIsSearchFailed(false);
    setTitleInputError(false);
    setRankInputError(false);
    setIsAddOpen(true);
  };

  const openEditApplication = (application: HousingApplication) => {
    setEditingApplicationId(application.id);
    setDraftTitle(application.title);
    setDraftRank(String(application.rank));
    setDraftComplexName(application.complexName ?? '');
    setDraftArea(application.area);
    setDraftHousingType(application.housingType ?? '');
    setDraftSuplyTy(application.suplyTy ?? '');
    setDraftSearchKeyword(application.complexName ?? application.title);
    setSearchResults([]);
    setSelectedComplex(undefined);
    setSearchFeedback('');
    setIsSearchFailed(false);
    setTitleInputError(false);
    setRankInputError(false);
    setIsAddOpen(true);
  };

  const searchOfficialComplexes = async () => {
    const keyword = draftSearchKeyword.trim();
    const brtcCode = getBrtcCode(draftArea);
    if (!keyword) {
      showDialog('검색어가 필요해요', '단지명이나 공고명 일부만 입력해도 찾을 수 있어요.\n예: 성남산단, 위례35', { tone: 'info' });
      return;
    }
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setIsSearching(true);
    setIsSearchFailed(false);
    setSearchFeedback('공식 공고를 찾고 있어요…');
    try {
      const results = await searchComplexes(keyword, brtcCode, controller.signal);
      setSearchResults(results);
      setSearchFeedback(results.length > 0 ? `${results.length}개의 공식 단지를 찾았어요. 하나를 선택해주세요.` : '검색 결과가 없어요. 지역이나 검색어를 조금 바꿔보세요.');
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : '잠시 후 다시 시도해주세요.';
      setSearchResults([]);
      setIsSearchFailed(true);
      setSearchFeedback(`${message} 검색이 계속 안 되면 아래에 단지명을 직접 입력해주세요.`);
      showDialog('공고 검색 실패', message, { tone: 'error' });
    } finally {
      if (searchAbortRef.current === controller) {
        searchAbortRef.current = null;
        setIsSearching(false);
      }
    }
  };

  const cancelSearch = () => {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    setIsSearching(false);
    setSearchFeedback('검색을 취소했어요.');
  };

  const chooseOfficialComplex = (result: ComplexSearchResult) => {
    setSelectedComplex(result);
    if (result.noticeTitle) setDraftTitle(result.noticeTitle);
    else if (!draftTitle.trim()) setDraftTitle(result.complexName);
    setDraftComplexName(result.complexName);
    setDraftArea(result.area);
    setDraftSuplyTy(result.suplyTy ?? '');
    setDraftHousingType('');
    setSearchResults([]);
    setSearchFeedback(result.source === 'notice' ? '모집공고가 선택됐어요. 예비입주자 발표 뒤 대기현황이 올라오면 자동으로 연결돼요.' : '공식 정보가 선택됐어요. 주택형을 골라주세요.');
  };

  const deleteEvent = (eventId: string) => {
    const event = data.events?.find((item) => item.id === eventId);
    if (!event) return;
    showDialog('일정 삭제', `${event.title} 일정을 삭제할까요?`, {
      tone: 'error',
      cancelLabel: '취소',
      confirmLabel: '삭제',
      destructive: true,
      onConfirm: () => updateData({ ...data, events: (data.events ?? []).filter((item) => item.id !== eventId) }),
    });
  };

  const weeklyTip = tipOfWeek();
  const openTip = (action: TipAction) => {
    if (action === 'suggest') setIsSuggestOpen(true);
    else if (action === 'event') setIsAddEventOpen(true);
    else if (action === 'history') { if (selected) setIsHistoryOpen(true); else router.navigate('/explore'); }
    else if (action === 'checklist') router.navigate('/checklist');
    else router.navigate({ pathname: '/notices', params: { mode: action === 'waiting' ? 'waiting' : 'notices', at: String(Date.now()) } });
  };

  const closeAddTask = () => {
    setIsAddTaskOpen(false);
    setEditingTask(undefined);
    setPickedTemplate(undefined);
  };

  const deleteApplication = (applicationId: string) => {
    const application = applications.find((item) => item.id === applicationId);
    if (!application) return;
    showDialog('신청 내역 삭제', `${application.title} 내역을 삭제할까요?`, {
      tone: 'error',
      cancelLabel: '취소',
      confirmLabel: '삭제',
      destructive: true,
      onConfirm: () => {
        const remaining = applications.filter((item) => item.id !== applicationId);
        updateData({ ...data, applications: remaining, deletedApplicationIds: [...(data.deletedApplicationIds ?? []), applicationId].slice(-200) });
        setSelectedId(remaining[0]?.id);
        setEditingApplicationId(undefined);
        setIsAddOpen(false);
      },
    });
  };

  const saveApplication = () => {
    if (!isLoggedIn) {
      setIsProfileOpen(true);
      return;
    }
    const title = draftTitle.trim();
    const rank = Number(draftRank);
    if (!title) {
      setTitleInputError(true);
      showDialog('공고명을 입력해주세요', '신청 내역을 저장하려면 공고명이나 식별할 수 있는 이름이 필요해요.', { tone: 'info' });
      return;
    }
    if (!Number.isFinite(rank) || rank < 1) {
      setRankInputError(true);
      showDialog('예비순번을 입력해주세요', '예비순번이 있어야 이후 순번 변동을 기록하고 알림을 받을 수 있어요.', { tone: 'info' });
      return;
    }
    const complexName = selectedComplex?.complexName || draftComplexName.trim() || title;
    const area = selectedComplex?.area || draftArea.trim() || '지역 미등록';
    const housingType = draftHousingType.trim() || undefined;
    const existingApplication = editingApplicationId ? applications.find((item) => item.id === editingApplicationId) : undefined;
    // 수정할 때 단지를 다시 고르지 않으면 지역 이름으로 코드를 구하고, 그래도 없으면 원래 코드를 둔다.
    const brtcCode = selectedComplex?.brtcCode || getBrtcCode(area) || existingApplication?.brtcCode;
    const suplyTy = draftSuplyTy.trim() || selectedComplex?.suplyTy || existingApplication?.suplyTy;
    const houseTy = selectedComplex?.houseTy || existingApplication?.houseTy;
    const selectedType = applicationTypeLabel({ suplyTy, housingType });
    if (editingApplicationId) {
      const next = {
        ...data,
        applications: applications.map((item) => item.id === editingApplicationId ? {
          ...item,
          title,
          area,
          complexName,
          brtcCode,
          suplyTy,
          houseTy,
          housingType,
          type: selectedType,
          initials: title.replace(/\s/g, '').slice(0, 2).toUpperCase(),
          updatedAt: '방금 전',
          // 단지나 주택형이 바뀌면 이전 대기인원과 비교할 수 없으므로 추정을 처음부터 다시 한다.
          ...(item.complexName !== complexName || item.housingType !== housingType ? { waitAdvance: 0, publicWaitCount: undefined, publicWaitHistory: undefined } : {}),
        } : item),
      };
      updateData(next);
      setSelectedId(editingApplicationId);
    } else {
      const now = new Date().toISOString().slice(0, 10);
    const newApplication: HousingApplication = {
      id: `application-${Date.now()}`,
      title,
      type: selectedType,
      area,
      rank,
      previousRank: rank,
      color: '#e4f1ec',
      initials: title.replace(/\s/g, '').slice(0, 2).toUpperCase(),
      updatedAt: '방금 전',
      history: [{ rank, recordedAt: now }],
      complexName,
      brtcCode,
      suplyTy,
      houseTy,
      housingType,
    };
    const next = { ...data, applications: [...applications, newApplication], notifications: [makeNotification('신청 내역을 저장했어요', `${title} ${rank}번을 기록했습니다.`), ...data.notifications] };
    updateData(next);
    setSelectedId(newApplication.id);
    }
    setDraftTitle('');
    setDraftRank('');
    setDraftComplexName('');
    setDraftArea('');
    setDraftHousingType('');
    setDraftSuplyTy('');
    setDraftSearchKeyword('');
    setSearchResults([]);
    setSelectedComplex(undefined);
    setEditingApplicationId(undefined);
    setIsAddOpen(false);
  };

  // 지난 순번 기록을 고치면 날짜순으로 정렬하고, 가장 최근 기록을 현재 순번으로 삼는다.
  const saveRankHistory = (nextHistory: RankSnapshot[]) => {
    if (!selected || nextHistory.length === 0) return;
    const history = [...nextHistory].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
    const latest = history[history.length - 1];
    const previousLatest = [...selected.history].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt)).at(-1);
    const latestChanged = previousLatest?.recordedAt !== latest.recordedAt || previousLatest?.rank !== latest.rank;
    const updated: HousingApplication = {
      ...selected,
      history,
      rank: latest.rank,
      previousRank: history.length > 1 ? history[history.length - 2].rank : latest.rank,
      // 예상 순번은 마지막으로 기록한 순번부터 다시 계산한다.
      ...(latestChanged ? { waitAdvance: 0 } : {}),
    };
    updateData({ ...data, applications: applications.map((item) => item.id === selected.id ? updated : item) });
  };

  const saveRank = () => {
    if (!selected) return;
    const nextRank = Number(draftRank);
    if (!Number.isFinite(nextRank) || nextRank < 1) {
      showDialog('순번을 입력해주세요', '현재 예비순번은 1번 이상 숫자로 입력해야 해요.', { tone: 'info' });
      return;
    }
    const moved = selected.rank - nextRank;
    const updated: HousingApplication = { ...selected, previousRank: selected.rank, rank: nextRank, waitAdvance: 0, updatedAt: '방금 전', history: [...selected.history, { rank: nextRank, recordedAt: new Date().toISOString().slice(0, 10) }] };
    const notification = moved > 0 ? makeNotification(`${selected.title} 순번이 상승했어요`, `${selected.rank}번에서 ${nextRank}번으로 ${moved}계단 가까워졌어요.`) : makeNotification(`${selected.title} 순번을 기록했어요`, `현재 순번은 ${nextRank}번입니다.`);
    updateData({ ...data, applications: applications.map((item) => item.id === selected.id ? updated : item), notifications: [notification, ...data.notifications] });
    setDraftRank('');
    setIsRankOpen(false);
    // 순번이 올라간 기분 좋은 순간에 한 번만 별점을 부탁한다.
    if (moved > 0) {
      void shouldAskReview().then((shouldAsk) => {
        if (!shouldAsk) return;
        void markReviewAsked();
        openAfterSheetCloses(() => showDialog('순번이 올라갔어요!', `${moved}계단 가까워졌어요. 내 차례가 도움이 되고 있다면 별점을 남겨 주세요. 다른 분들이 앱을 찾는 데 큰 힘이 돼요.`, {
          tone: 'success',
          confirmLabel: '별점 남기기',
          cancelLabel: '다음에',
          onConfirm: () => { void openStoreReview(); },
        }));
      });
    }
  };

  if (!isReady) return <View style={styles.screen} />;

  return (
    // Android에서 탭을 다시 누르면 맨 위로 올라가려면 ScrollView가 화면의 첫 자식 줄에 있어야 해서, 바깥 View 없이 SafeAreaView를 루트로 둔다.
    <TabScreen style={styles.screen} edges={['top']}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + 92 }}>
          <View style={styles.header}>
            <View style={styles.brandLine}>
              <View style={styles.logo}><View style={styles.logoDot} /></View>
              <Text style={styles.brand}>내 차례</Text>
            </View>
            <View style={styles.headerActions}>
              <Pressable style={styles.profileButton} accessibilityLabel="내 정보" onPress={() => { setDraftProfileName(profileName); setIsProfileOpen(true); }}>
                <Text style={styles.profileInitial}>{profileName ? profileName.slice(0, 1) : '내'}</Text>
              </Pressable>
              <Pressable style={styles.notification} accessibilityLabel="알림" onPress={() => isLoggedIn ? setIsNotificationOpen(true) : setIsProfileOpen(true)}>
                <SymbolView name={{ ios: 'bell', android: 'notifications', web: 'notifications' }} size={18} weight="medium" tintColor="#6e8178" />
                {isLoggedIn && data.notifications.some((item) => !item.read) && <View style={styles.notificationDot} />}
              </Pressable>
            </View>
          </View>

          <View style={styles.greetingBlock}>
            <Text style={styles.dateLabel}>{weekday.toUpperCase()}</Text>
            <Text style={styles.greeting}>{greetingFor(new Date().getHours())}{profileName ? `, ${profileName}님` : ''} <Text style={styles.star}>✦</Text></Text>
            <Text style={styles.greetingSub}>오늘도 내 차례에 한 걸음 가까워지고 있어요.</Text>
          </View>

          {isLoggedIn && selected ? <>
          <View style={styles.heroCard}>
            <View style={styles.heroContent}>
              <View style={styles.liveRow}><View style={styles.liveDot} /><Text style={styles.liveText}>가장 가까운 내 차례</Text></View>
              <Text style={styles.heroTitle}>{selected.title}</Text>
              <Text style={styles.heroMeta}>{applicationTypeLabel(selected)}  ·  {selected.area}</Text>
              <Text style={styles.rankLabel}>현재 예비순번</Text>
              <View style={styles.rankLine}><Text style={styles.heroRank}>{selected.rank}<Text style={styles.rankUnit}>번</Text></Text>{estimatedRank !== undefined ? <View style={styles.changeBox}><Text style={styles.changeText}>예상 {estimatedRank}번</Text><Text style={styles.changeLabel}>대기인원 감소 기준 추정</Text></View> : <View style={styles.changeBox}><Text style={styles.changeText}>↓ {rankChange}계단</Text><Text style={styles.changeLabel}>지난 확인 대비</Text></View>}</View>
              {/* 예상 시기는 대기현황 시트 안에 있어 찾기 어렵다는 문의가 있어 홈 카드에서도 보여준다. */}
              <Pressable style={styles.heroEstimate} onPress={() => setStatusSheet('waiting')} accessibilityRole="button">
                <Text style={styles.heroEstimateLabel}>내 차례까지</Text>
                <Text style={styles.heroEstimateValue}>{waitEstimateShort ?? '예상 시기 보기'}  ›</Text>
              </Pressable>
              <Pressable style={styles.detailButton} onPress={() => { setDraftRank(String(selected.rank)); setIsRankOpen(true); }}><Text style={styles.detailText}>순번 업데이트  →</Text></Pressable>
            </View>
            <HomeIllustration />
          </View>

          <View style={styles.statusShortcuts}>
            <Text style={styles.cardEyebrow}>HOUSING STATUS</Text>
            <View style={styles.statusShortcutRow}>
              <Pressable style={styles.statusShortcut} onPress={() => setStatusSheet('waiting')}>
                <View style={styles.statusShortcutTop}><Text style={styles.statusShortcutTitle}>공개 대기현황</Text><Text style={styles.statusShortcutArrow}>›</Text></View>
                <Text style={styles.statusShortcutSummary}>{isSyncing ? '현황 확인 중…' : selected.publicWaitCount !== undefined ? `현재 대기 ${selected.publicWaitCount}명${waitEstimateShort ? ` · ${waitEstimateShort}` : ''}` : selected.publicWaitBreakdown?.length ? `${selected.publicWaitBreakdown.length}개 주택형 확인` : waitEstimate?.status === 'estimated' && waitEstimateShort ? `내 순번 기준 · ${waitEstimateShort}` : '눌러서 자세히 보기'}</Text>
              </Pressable>
              <Pressable style={styles.statusShortcut} onPress={() => setStatusSheet('vacancy')}>
                <View style={styles.statusShortcutTop}><Text style={styles.statusShortcutTitle}>공가현황</Text><Text style={styles.statusShortcutArrow}>›</Text></View>
                <Text style={styles.statusShortcutSummary}>{isVacancySyncing ? '현황 확인 중…' : selected.vacancyBreakdown?.length ? `공가 ${vacancyTotalCount}호` : '눌러서 자세히 보기'}</Text>
              </Pressable>
            </View>
            <Pressable style={[styles.statusShortcut, styles.statusShortcutWide]} onPress={() => { setStatusSheet('complex'); if (!selected.complexInfo && !isVacancySyncing) void runVacancySync(selected); }}>
              <View style={styles.statusShortcutTop}><Text style={styles.statusShortcutTitle}>단지 정보</Text><Text style={styles.statusShortcutArrow}>›</Text></View>
              <Text style={styles.statusShortcutSummary}>{selected.complexInfo ? [selected.complexInfo.households ? `${selected.complexInfo.households.toLocaleString()}세대` : null, selected.complexInfo.moveInMonth ? `${selected.complexInfo.moveInMonth} 입주` : null, '주소·주택형·지난 공고'].filter(Boolean).join(' · ') : '주소, 주택형, 지난 모집공고 보기'}</Text>
            </Pressable>
          </View>

          <View style={styles.progressCard}>
            <View style={styles.progressTop}><View><Text style={styles.cardEyebrow}>MY PROGRESS</Text><Text style={styles.cardTitle}>입주 준비도</Text></View><Text style={styles.progressPercent}>{progressPercent}%</Text></View>
            <View style={styles.progressRow}><View style={styles.progressStat}><Text style={styles.progressFraction}>{completed}/{tasks.length}</Text><Text style={styles.progressStatLabel}>단계 완료</Text></View><View style={styles.progressCopy}><View style={styles.progressBarTrack}><View style={[styles.progressBarFill, { width: `${progressPercent}%` }]} /></View><Text style={styles.progressStrong}>{tasks.length ? '잘하고 있어요!' : '준비할 일을 추가해보세요'}</Text><Text style={styles.progressSub}>{tasks.length ? <>서류 준비를 마치면{`\n`}거의 다 왔어요.</> : '신청 내역에 맞는 체크리스트를 만들어보세요.'}</Text><Pressable onPress={() => router.replace('/checklist')}><Text style={styles.checklistLink}>체크리스트 열기  →</Text></Pressable></View></View>
          </View>

          <View style={styles.sectionHeader}><View><Text style={styles.cardEyebrow}>MY APPLICATIONS</Text><Text style={styles.sectionTitle}>내 신청 현황 <Text style={styles.countPill}>{applications.length}</Text></Text></View><Pressable onPress={openAddApplication} style={styles.addSmall}><Text style={styles.addSmallText}>＋ 추가</Text></Pressable></View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.applicationList}>
            {applications.map((item) => <Pressable key={item.id} onPress={() => setSelectedId(item.id)} onLongPress={() => deleteApplication(item.id)} accessibilityHint="길게 누르면 삭제할 수 있어요" style={[styles.applicationCard, selectedId === item.id && styles.applicationSelected]}><View style={styles.applicationCardHeader}><View style={[styles.appIcon, { backgroundColor: item.color }]}><Text style={styles.appInitials}>{item.initials}</Text></View><Pressable style={styles.editApplicationButton} onPress={() => openEditApplication(item)}><Text style={styles.editApplicationText}>수정</Text></Pressable></View><Text style={styles.appTitle} numberOfLines={1}>{item.title}</Text><Text style={styles.appMeta}>{applicationTypeLabel(item)}</Text><View style={styles.appRankLine}><Text style={styles.appRank}>{item.rank}<Text style={styles.appRankUnit}>번</Text></Text>{item.rank !== item.previousRank ? <Text style={styles.upTag}>↓ {item.previousRank - item.rank}</Text> : <Text style={styles.sameTag}>변동 없음</Text>}</View><Text style={styles.appUpdated}>{item.updatedAt}</Text></Pressable>)}
          </ScrollView>

          <View style={styles.lowerHeader}><View><Text style={styles.cardEyebrow}>SCHEDULE</Text><Text style={styles.sectionTitle}>다가오는 일정 <Text style={styles.taskCount}>{upcoming.length}</Text></Text></View><Pressable onPress={() => setIsAddEventOpen(true)}><Text style={styles.moreText}>일정 추가  ＋</Text></Pressable></View>
          <View style={styles.taskCard}>{upcoming.length === 0 ? <Pressable style={styles.eventEmpty} onPress={() => setIsAddEventOpen(true)}><Text style={styles.eventEmptyText}>서류 마감일이나 계약일을 추가하면 하루 전에 알려드려요. 공고 탭에서 접수일을 바로 추가할 수도 있어요.</Text></Pressable> : upcoming.slice(0, 4).map((event, index) => <Pressable key={event.id} onLongPress={() => deleteEvent(event.id)} onPress={() => { if (event.url) void Linking.openURL(event.url); }} style={[styles.eventRow, index === Math.min(upcoming.length, 4) - 1 && styles.eventRowLast]} accessibilityHint="길게 누르면 삭제할 수 있어요"><View style={styles.eventDday}><Text style={styles.eventDdayText}>{formatDday(event)}</Text></View><View style={styles.taskText}><Text style={styles.taskTitle} numberOfLines={1}>{event.title}</Text><Text style={styles.eventMeta}>{kindLabel(event.kind)} · {formatEventDate(event)}{event.url ? '  ↗' : ''}</Text></View></Pressable>)}{upcoming.length > 4 && <Text style={styles.eventMore}>외 {upcoming.length - 4}개 일정</Text>}</View>

          <View style={styles.lowerHeader}><View><Text style={styles.cardEyebrow}>NEXT STEPS</Text><Text style={styles.sectionTitle}>준비할 일 <Text style={styles.taskCount}>{completed}/{tasks.length}</Text></Text></View><Pressable onPress={() => setIsAddTaskOpen(true)}><Text style={styles.moreText}>할 일 추가  ＋</Text></Pressable></View>
          <View style={styles.taskCard}>{tasks.map((task) => <Pressable key={task.id} onPress={() => toggleTask(task.id)} onLongPress={() => { setEditingTask(task); setIsAddTaskOpen(true); }} style={styles.taskRow}><View style={[styles.checkbox, task.done && styles.checkboxDone]}>{task.done && <Text style={styles.checkMark}>✓</Text>}</View><View style={styles.taskText}><Text style={[styles.taskTitle, task.done && styles.taskDone]}>{task.title}</Text><Text style={styles.taskDetail}>{task.detail}</Text>{task.dueDate && (() => { const due = formatTaskDue(task.dueDate); return <Text style={[styles.taskDue, due.overdue && !task.done && styles.taskDueOverdue]}>{due.label}</Text>; })()}</View></Pressable>)}</View>

          <Pressable style={({ pressed }) => [styles.tipBanner, pressed && weeklyTip.action && { opacity: 0.7 }]} disabled={!weeklyTip.action} onPress={() => weeklyTip.action && openTip(weeklyTip.action)}><View style={styles.tipCircle}><Text style={styles.tipSpark}>✦</Text></View><View style={{ flex: 1 }}><Text style={styles.tipTitle}>이번 주의 팁</Text><Text style={styles.tipBody}>{weeklyTip.text}</Text></View>{weeklyTip.action && <Chevron />}</Pressable>
          </> : <View style={styles.guestCard}>
            <View style={styles.guestIcon}><Text style={styles.guestIconText}>♧</Text></View>
            <Text style={styles.guestTitle}>{isLoggedIn ? '신청 내역을 추가해보세요' : '내 신청을 안전하게 관리해요'}</Text>
            <Text style={styles.guestBody}>{isLoggedIn ? '공고명과 예비순번을 등록하면 변동 알림을 받을 수 있어요.' : '로그인 후 예비순번과 신청 정보를 등록하면 변동 알림을 받을 수 있어요.'}</Text>
            <View style={styles.onboardingSteps}>
              {ONBOARDING_STEPS.map((step, index) => <View key={step.title} style={styles.onboardingStep}>
                <View style={styles.onboardingNumber}><Text style={styles.onboardingNumberText}>{index + 1}</Text></View>
                <View style={styles.onboardingCopy}><Text style={styles.onboardingTitle}>{step.title}</Text><Text style={styles.onboardingBody}>{step.body}</Text></View>
              </View>)}
            </View>
            <Pressable style={styles.guestButton} onPress={() => isLoggedIn ? setIsAddOpen(true) : setIsProfileOpen(true)}><Text style={styles.guestButtonText}>{isLoggedIn ? '신청 내역 추가하기  →' : '로그인하기  →'}</Text></Pressable>
          </View>}
          <View style={styles.growthLinks}>
            <Pressable onPress={() => void shareApp()} hitSlop={8}><Text style={styles.growthLinkText}>친구에게 내 차례 알려주기</Text></Pressable>
            <Text style={styles.growthDivider}>·</Text>
            <Pressable onPress={() => void openStoreReview()} hitSlop={8}><Text style={styles.growthLinkText}>별점 남기기</Text></Pressable>
          </View>
        </ScrollView>

      {selected && <SheetModal visible={statusSheet !== null} backdropColor="#203b3066" onRequestClose={() => setStatusSheet(null)}>
        <View style={styles.statusSheetBackdrop}>
          <Pressable style={styles.statusSheetDismissArea} onPress={() => setStatusSheet(null)} accessibilityLabel="닫기" />
          <View style={styles.statusSheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.cardEyebrow}>{statusSheet === 'waiting' ? 'PUBLIC WAITING STATUS' : statusSheet === 'vacancy' ? 'LH VACANCY STATUS' : 'COMPLEX INFO'}</Text>
                <Text style={styles.modalTitle}>{statusSheet === 'waiting' ? '공개 대기현황' : statusSheet === 'vacancy' ? '주택형별 공가현황' : '단지 정보'}</Text>
              </View>
              <Pressable onPress={() => setStatusSheet(null)} accessibilityLabel="닫기"><Text style={styles.closeText}>×</Text></Pressable>
            </View>
            <Text style={styles.sheetComplexName} numberOfLines={2}>{selected.complexName || selected.title}</Text>
            {/* 내용은 시트 맨 아래까지 스크롤되게 두고, 끝까지 내렸을 때만 홈 인디케이터만큼 여백을 준다. */}
            <ScrollView style={styles.statusSheetScroll} contentContainerStyle={{ paddingBottom: insets.bottom + 16 }} showsVerticalScrollIndicator={false}>
              {statusSheet === 'waiting' ? <>
                <Text style={styles.sheetDescription}>{isSyncing ? '마이홈 공개 현황을 확인하고 있어요…' : selected.syncMessage || (selected.housingType && selected.publicWaitCount !== undefined ? `${selected.housingType}형 현재 대기인원 ${selected.publicWaitCount}명` : '주택형별로 공개된 대기인원을 확인해요.')}</Text>
                <Pressable style={styles.sheetRefreshButton} onPress={() => void runPublicSync(selected, pushTokenRef.current, true)} disabled={isSyncing}><Text style={styles.sheetRefreshText}>{isSyncing ? '확인 중…' : '대기현황 지금 확인'}</Text></Pressable>
                {selected.publicWaitBreakdown?.length ? <View style={styles.sheetDataPanel}>
                  <View style={styles.breakdownPanelHeader}><Text style={styles.breakdownPanelTitle}>주택형별 대기인원 · 1년 퇴거</Text><Text style={styles.breakdownPanelHint}>{selected.housingType ? `${selected.housingType} 선택됨` : '전체'}</Text></View>
                  {selected.publicWaitBreakdown.map((item) => <View key={item.label} style={styles.typeRow}>
                    <View style={styles.typeName}><Text style={styles.typeLabel}>{item.label}</Text>{selected.housingType === item.label && <Text style={styles.myTypeLabel}>내 주택형</Text>}</View>
                    <View style={styles.typeBarTrack}><View style={[styles.typeBarFill, { width: `${Math.max(5, (item.count / publicMaxWait) * 100)}%` }]} /></View>
                    <View style={styles.typeCountBox}><Text style={styles.typeCount}>{item.count}명</Text>{item.moveOut !== undefined && <Text style={styles.typeMoveOut}>1년 퇴거 {item.moveOut}</Text>}</View>
                  </View>)}
                </View> : <Text style={styles.sheetEmpty}>{selected.syncMessage || '아직 공개 대기현황이 없어요. 다시 확인해 주세요.'}</Text>}
                {/* 공개 대기현황과 단지가 맞지 않아도 직접 기록한 순번만으로 예상할 수 있다. */}
                {waitEstimate && <View style={styles.estimatePanel}>
                  <Text style={styles.breakdownPanelTitle}>내 차례까지 예상</Text>
                  <Text style={styles.estimateText}>{selected.syncStatus !== 'synced' && waitEstimate.status !== 'estimated' ? '공개 대기현황과 맞는 단지가 없어도, 순번을 2주 이상 간격으로 두 번 넘게 기록하면 내 순번이 줄어든 속도로 예상 시기를 알려드려요.' : formatWaitEstimate(waitEstimate)}</Text>
                  {waitEstimate.status === 'estimated' && <Text style={styles.estimateBasis}>{waitEstimate.source === 'rank' ? `순번 기록 ${waitEstimate.days}일 동안 ${waitEstimate.decrease}칸 앞당겨진 속도와` : waitEstimate.source === 'moveout' ? `최근 1년 동안 ${waitEstimate.decrease}세대가 퇴거한 속도와` : `최근 ${waitEstimate.days}일 동안 대기인원이 ${waitEstimate.decrease}명 줄어든 속도와`} {estimatedRank !== undefined ? '예상' : '현재'} 순번 {estimatedRank ?? selected.rank}번 기준이에요. 공가 발생에 따라 크게 달라질 수 있어요.</Text>}
                </View>}
                <TrendChart title="내 순번 변화" unit="번" points={selected.history.map((snapshot) => ({ value: snapshot.rank, recordedAt: snapshot.recordedAt }))} emptyText="순번을 두 번 이상 기록하면 변화를 그래프로 보여드려요." />
                <Pressable style={styles.chartLink} onPress={() => { setStatusSheet(null); openAfterSheetCloses(() => setIsHistoryOpen(true)); }}><Text style={styles.chartLinkText}>순번 직접 입력하기 ›</Text></Pressable>
                {selected.syncStatus === 'synced' && <TrendChart title="대기인원 변화" unit="명" points={(selected.publicWaitHistory ?? []).map((snapshot) => ({ value: snapshot.count, recordedAt: snapshot.recordedAt }))} emptyText="대기인원이 바뀌면 날짜별로 기록해 그래프로 보여드려요." />}
                {selected.syncStatus === 'synced' && <Text style={styles.sheetFootnote}>서버가 주기적으로 확인하는 공개 대기인원이에요.</Text>}
                {selected.publicWaitUpdatedAt && <Text style={styles.sheetUpdated}>마지막 확인 {new Date(selected.publicWaitUpdatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Text>}
              </> : statusSheet === 'vacancy' ? <>
                <Text style={styles.sheetDescription}>{isVacancySyncing ? 'LH 부동산맵에서 공가 호수를 확인하고 있어요…' : selected.vacancyMessage || 'LH 부동산맵에 표시되는 월말 기준 공가 현황이에요.'}</Text>
                {!isVacancySyncing && selected.vacancyStatus !== 'no_match' && selected.complexInfo?.lhName && <Text style={styles.sheetDescription}>LH 부동산맵의 ‘{selected.complexInfo.lhName}’ 기준이에요{selected.lhComplex ? '(직접 고른 단지)' : ''}. 다른 단지라면 아래에서 직접 골라 주세요.</Text>}
                <Pressable style={styles.sheetRefreshButton} onPress={() => void runVacancySync(selected)} disabled={isVacancySyncing}><Text style={styles.sheetRefreshText}>{isVacancySyncing ? '확인 중…' : '공가현황 지금 확인'}</Text></Pressable>
                <LhComplexPicker key={selected.id} initialKeyword={(selected.complexName || selected.title).replace(/휴먼시아|주공|아파트|\s+/g, '').replace(/\d+단지$/, '')} brtcCode={selected.brtcCode} picked={selected.lhComplex} onPick={(option) => chooseLhComplex({ id: option.id, name: option.name })} onReset={() => chooseLhComplex(undefined)} />
                {selected.vacancyBreakdown?.length ? <View style={styles.sheetDataPanel}>
                  {selected.vacancyBreakdown.map((item) => <View key={item.label} style={styles.vacancyRow}>
                    <Text style={styles.vacancyType}>{item.label}</Text>
                    <Text style={styles.vacancyCount}>{item.count}<Text style={styles.vacancyUnit}>호</Text></Text>
                  </View>)}
                </View> : <Text style={styles.sheetEmpty}>{selected.vacancyMessage || '아직 조회된 공가 현황이 없어요. 다시 확인해 주세요.'}</Text>}
                <Text style={styles.sheetFootnote}>공가 수는 매월 말 기준이에요. 진행 중인 모집과 하자보수 물량 등이 반영되지 않아 실제 공급 가능 호수와 다를 수 있어요.</Text>
                {selected.vacancyUpdatedAt && <Text style={styles.sheetUpdated}>마지막 확인 {new Date(selected.vacancyUpdatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Text>}
              </> : <ComplexInfoPanel info={selected.complexInfo} housingType={selected.housingType} isLoading={isVacancySyncing} onLoad={() => void runVacancySync(selected)} />}
            </ScrollView>
          </View>
          {dialog && <View style={styles.dialogLayer}><CustomDialog dialog={dialog} onDismiss={() => setDialog(null)} /></View>}
        </View>
      </SheetModal>}

      <SheetModal visible={isAddOpen} backdropColor="#203b3088" onRequestClose={() => setIsAddOpen(false)}>
        <KeyboardAvoidingView behavior="padding" style={[styles.modalBackdrop, { paddingTop: insets.top + 12 }]}><Pressable style={StyleSheet.absoluteFill} onPress={() => setIsAddOpen(false)} accessibilityLabel="닫기" />
          <View style={[styles.modalCard, styles.formModalCard]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.cardEyebrow}>{editingApplicationId ? 'EDIT APPLICATION' : 'NEW APPLICATION'}</Text>
                <Text style={styles.modalTitle}>{editingApplicationId ? '신청 내역 수정' : '신청 내역 추가'}</Text>
              </View>
              <Pressable onPress={() => setIsAddOpen(false)}><Text style={styles.closeText}>×</Text></Pressable>
            </View>
            <ScrollView style={styles.formModalScroll} contentContainerStyle={[styles.formModalContent, { paddingBottom: 36 + sheetInset }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" showsVerticalScrollIndicator={false}>
            <Text style={styles.modalCopy}>단지명 일부로 검색해서 결과를 고르면 공식 단지명과 지역이 자동으로 채워져요. 직접 입력하면 대기현황이 연결되지 않을 수 있어요.</Text>
            <Text style={styles.inputLabel}>공고·단지 검색</Text>
            <View style={styles.searchRow}>
              <TextInput value={draftSearchKeyword} onChangeText={setDraftSearchKeyword} onSubmitEditing={() => void searchOfficialComplexes()} returnKeyType="search" placeholder="예: 성남산단 또는 마곡" placeholderTextColor="#a9b4ae" style={styles.searchInput} />
              {isSearching ? <Pressable style={[styles.searchButton, styles.searchCancelButton]} onPress={cancelSearch} accessibilityLabel="검색 취소"><Text style={[styles.searchButtonText, styles.searchCancelText]}>취소</Text></Pressable> : <Pressable style={styles.searchButton} onPress={() => void searchOfficialComplexes()}><Text style={styles.searchButtonText}>검색</Text></Pressable>}
            </View>
            <Text style={styles.inputHint}>단지명 일부만 입력해도 전국에서 찾아요. 결과를 고르면 지역과 공식 단지명이 자동으로 채워져요.</Text>
            <Text style={styles.inputLabel}>지역 (선택)</Text>
            <TextInput value={draftArea} onChangeText={(value) => { setDraftArea(value); setSelectedComplex(undefined); }} placeholder="결과가 너무 많을 때만 입력해요. 예: 경기 성남시" placeholderTextColor="#a9b4ae" style={styles.input} />
            {!!searchFeedback && <Text style={[styles.searchFeedback, isSearching && styles.searchFeedbackLoading, isSearchFailed && styles.searchFeedbackError]}>{searchFeedback}</Text>}
            {searchResults.length > 0 && <ScrollView style={styles.searchResults} nestedScrollEnabled keyboardShouldPersistTaps="handled">
              {searchResults.map((result) => <Pressable key={result.id} style={styles.searchResult} onPress={() => chooseOfficialComplex(result)}>
                {result.source === 'notice' && <Text style={styles.searchResultBadge}>모집공고 · {noticeStage(result)}</Text>}
                <Text style={styles.searchResultTitle}>{result.complexName}</Text>
                <Text style={styles.searchResultMeta}>{result.area}{result.suplyTy ? ` · ${result.suplyTy}` : ''}</Text>
                {!!result.address && <Text style={styles.searchResultAddress} numberOfLines={1}>{result.address}</Text>}
                {result.source === 'notice' ? <Text style={styles.searchResultTypes} numberOfLines={1}>{result.noticeTitle}  →</Text>
                  : <Text style={styles.searchResultTypes}>{result.housingTypes.length ? `주택형 ${result.housingTypes.slice(0, 4).join(', ')}` : '주택형 정보 확인 필요'}  →</Text>}
              </Pressable>)}
            </ScrollView>}
            {selectedComplex ? <View style={styles.selectedComplexCard}>
              <View style={styles.selectedComplexHeader}><Text style={styles.selectedComplexLabel}>공식 정보 선택됨</Text><Pressable onPress={() => setSelectedComplex(undefined)}><Text style={styles.changeSelection}>다시 검색</Text></Pressable></View>
              <Text style={styles.selectedComplexName}>{selectedComplex.complexName}</Text>
              <Text style={styles.selectedComplexMeta}>{selectedComplex.area}{selectedComplex.suplyTy ? ` · ${selectedComplex.suplyTy}` : ''}</Text>
            </View> : searchResults.length === 0 && <>
              <Text style={styles.inputLabel}>공식 단지명 (검색 실패 시 직접 입력)</Text>
              <TextInput value={draftComplexName} onChangeText={setDraftComplexName} placeholder="공식 단지명을 직접 입력할 수 있어요" placeholderTextColor="#a9b4ae" style={styles.input} />
            </>}
            <Text style={styles.inputLabel}>공고명</Text>
            <TextInput value={draftTitle} onChangeText={(value) => { setDraftTitle(value); setTitleInputError(false); }} placeholder="예: 행복주택 공고명" placeholderTextColor="#a9b4ae" style={[styles.input, titleInputError && styles.inputError]} />
            {titleInputError && <Text style={styles.inputErrorText}>공고명을 입력해주세요.</Text>}
            <Text style={styles.inputLabel}>공급 유형</Text>
            <View style={styles.housingTypeOptions}>
              {[...SUPPLY_TYPES, ...(draftSuplyTy && !SUPPLY_TYPES.includes(draftSuplyTy) ? [draftSuplyTy] : [])].map((type) => <Pressable key={type} style={[styles.housingTypeChip, draftSuplyTy === type && styles.housingTypeChipSelected]} onPress={() => setDraftSuplyTy(draftSuplyTy === type ? '' : type)}><Text style={[styles.housingTypeChipText, draftSuplyTy === type && styles.housingTypeChipTextSelected]}>{type}</Text></Pressable>)}
            </View>
            <Text style={styles.inputLabel}>주택형 (선택)</Text>
            <TextInput value={draftHousingType} onChangeText={setDraftHousingType} placeholder="예: 21A 또는 26A" placeholderTextColor="#a9b4ae" style={styles.input} />
            {selectedComplex && selectedComplex.housingTypes.length > 0 && <View style={styles.housingTypeOptions}>
              {selectedComplex.housingTypes.map((type) => <Pressable key={type} style={[styles.housingTypeChip, draftHousingType === type && styles.housingTypeChipSelected]} onPress={() => setDraftHousingType(type)}><Text style={[styles.housingTypeChipText, draftHousingType === type && styles.housingTypeChipTextSelected]}>{type}</Text></Pressable>)}
            </View>}
            <Text style={styles.inputLabel}>현재 예비순번 (필수)</Text>
            <TextInput value={draftRank} onChangeText={(value) => { setDraftRank(value); setRankInputError(false); }} editable={!editingApplicationId} keyboardType="number-pad" placeholder="예: 120" placeholderTextColor="#a9b4ae" style={[styles.input, editingApplicationId && styles.inputDisabled, rankInputError && styles.inputError]} />
            {rankInputError && <Text style={styles.inputErrorText}>예비순번을 입력해야 저장할 수 있어요.</Text>}
            {editingApplicationId && <Text style={styles.inputHint}>순번을 바꾸려면 홈 카드의 ‘순번 업데이트’를 이용해주세요.</Text>}
            {editingApplicationId && applications.length > 1 && (() => {
              const isWidgetApplication = widgetApplication?.id === editingApplicationId;
              return (
                <Pressable style={styles.widgetToggle} onPress={() => updateData({ ...data, widgetApplicationId: isWidgetApplication ? undefined : editingApplicationId })} accessibilityRole="checkbox" accessibilityState={{ checked: isWidgetApplication }}>
                  <View style={[styles.checkbox, isWidgetApplication && styles.checkboxDone]}>{isWidgetApplication && <Text style={styles.checkMark}>✓</Text>}</View>
                  <View style={styles.widgetToggleCopy}>
                    <Text style={styles.widgetToggleTitle}>위젯에 이 신청 보여주기</Text>
                    <Text style={styles.widgetToggleHint}>홈 화면·잠금 화면 위젯에 이 단지의 순번과 대기현황이 나와요.</Text>
                  </View>
                </Pressable>
              );
            })()}
            <Pressable style={styles.saveButton} onPress={saveApplication}><Text style={styles.saveButtonText}>{editingApplicationId ? '변경사항 저장하기  →' : '신청 내역 저장하기  →'}</Text></Pressable>
            {editingApplicationId && <Pressable style={styles.deleteButton} onPress={() => deleteApplication(editingApplicationId)}><Text style={styles.deleteButtonText}>이 신청 내역 삭제하기</Text></Pressable>}
            </ScrollView>
          </View>
          {dialog && <View style={styles.dialogLayer}><CustomDialog dialog={dialog} onDismiss={() => setDialog(null)} /></View>}
        </KeyboardAvoidingView>
      </SheetModal>

      {selected && <SheetModal visible={isRankOpen} backdropColor="#203b3088" onRequestClose={() => setIsRankOpen(false)}>
        <KeyboardAvoidingView behavior="padding" style={styles.modalBackdrop}><Pressable style={StyleSheet.absoluteFill} onPress={() => setIsRankOpen(false)} accessibilityLabel="닫기" /><View style={[styles.modalCard, { paddingBottom: 36 + sheetInset }]}><View style={styles.modalHeader}><View><Text style={styles.cardEyebrow}>UPDATE RANK</Text><Text style={styles.modalTitle}>현재 순번 기록</Text></View><Pressable onPress={() => setIsRankOpen(false)}><Text style={styles.closeText}>×</Text></Pressable></View><Text style={styles.modalCopy}>{selected.title}의 공고문이나 대기현황에서 확인한 최신 순번을 입력하세요.</Text><Text style={styles.inputLabel}>현재 예비순번</Text><TextInput value={draftRank} onChangeText={setDraftRank} keyboardType="number-pad" placeholder="예: 24" placeholderTextColor="#a9b4ae" style={styles.input} autoFocus /><Pressable onPress={() => void Linking.openURL(LH_APPLY_URL)} style={styles.lhLink}><Text style={styles.lhLinkText}>LH청약플러스에서 내 순번 확인하기 ↗</Text></Pressable><View style={styles.historyHeader}><Text style={styles.historyTitle}>최근 순번 이력</Text><Pressable onPress={() => { setIsRankOpen(false); openAfterSheetCloses(() => setIsHistoryOpen(true)); }} hitSlop={8}><Text style={styles.historyManage}>지난 기록 추가 ›</Text></Pressable></View><View style={styles.historyList}>{selected.history.slice(-3).reverse().map((snapshot) => <View key={`${snapshot.recordedAt}-${snapshot.rank}`} style={styles.historyRow}><Text style={styles.historyDate}>{snapshot.recordedAt}</Text><Text style={styles.historyRank}>{snapshot.rank}번</Text></View>)}</View><Pressable style={styles.saveButton} onPress={saveRank}><Text style={styles.saveButtonText}>순번 업데이트 저장  →</Text></Pressable></View>{dialog && <View style={styles.dialogLayer}><CustomDialog dialog={dialog} onDismiss={() => setDialog(null)} /></View>}</KeyboardAvoidingView>
      </SheetModal>}

      <AddTaskSheet visible={isAddTaskOpen} onClose={closeAddTask} editing={editingTask} prefill={pickedTemplate} onOpenSuggestions={() => { closeAddTask(); openAfterSheetCloses(() => setIsSuggestOpen(true)); }} onAdd={(title, detail, dueDate) => {
        const nextTasks = editingTask
          ? tasks.map((task) => task.id === editingTask.id ? { ...task, title, detail: detail || task.detail, dueDate } : task)
          : [...tasks, { id: `task-${Date.now()}`, title, detail: detail || '직접 추가한 준비 항목', done: false, ...(dueDate ? { dueDate } : {}), ...(pickedTemplate ? { templateId: pickedTemplate.id } : {}) }];
        updateData({ ...data, tasks: nextTasks });
        closeAddTask();
      }} />
      <ChecklistSuggestSheet visible={isSuggestOpen} onClose={() => setIsSuggestOpen(false)} addedIds={new Set(tasks.map((task) => task.templateId).filter((id): id is string => Boolean(id)))} onPick={(item) => { setIsSuggestOpen(false); setPickedTemplate(item); openAfterSheetCloses(() => setIsAddTaskOpen(true)); }} />

      {selected && <RankHistorySheet visible={isHistoryOpen} history={selected.history} onClose={() => setIsHistoryOpen(false)} onSave={saveRankHistory} />}

      <AddEventSheet visible={isAddEventOpen} onClose={() => setIsAddEventOpen(false)} onAdd={(title, kind, date) => {
        updateData({ ...data, events: [...(data.events ?? []), { id: `event-${Date.now()}`, title, kind, date }] });
        setIsAddEventOpen(false);
      }} />

      <SheetModal visible={isNotificationOpen} backdropColor="#203b3088" onRequestClose={() => setIsNotificationOpen(false)}>
        <View style={styles.modalBackdrop}><Pressable style={StyleSheet.absoluteFill} onPress={() => setIsNotificationOpen(false)} accessibilityLabel="닫기" /><View style={[styles.modalCard, { paddingBottom: 36 + sheetInset }]}><View style={styles.modalHeader}><View><Text style={styles.cardEyebrow}>NOTIFICATIONS</Text><Text style={styles.modalTitle}>알림 센터</Text></View><Pressable onPress={() => setIsNotificationOpen(false)}><Text style={styles.closeText}>×</Text></Pressable></View><ScrollView style={styles.notificationList}>{data.notifications.length === 0 ? <Text style={styles.emptyText}>아직 알림이 없어요.</Text> : data.notifications.map((item) => <View key={item.id} style={styles.notificationRow}><View style={styles.notificationIcon}><Text style={styles.tipSpark}>✦</Text></View><View style={styles.notificationCopy}><Text style={styles.notificationTitle}>{item.title}</Text><Text style={styles.notificationBody}>{item.body}</Text><Text style={styles.notificationTime}>{formatNotificationTime(item)}</Text></View></View>)}</ScrollView><Pressable style={styles.saveButton} onPress={() => { updateData({ ...data, notifications: data.notifications.map((item) => ({ ...item, read: true })) }); setIsNotificationOpen(false); }}><Text style={styles.saveButtonText}>모두 읽음 처리</Text></Pressable></View></View>
      </SheetModal>

      <SheetModal visible={isProfileOpen} backdropColor="#203b3088" onRequestClose={() => setIsProfileOpen(false)}>
                <KeyboardAvoidingView behavior="padding" style={styles.modalBackdrop}><Pressable style={StyleSheet.absoluteFill} onPress={() => setIsProfileOpen(false)} accessibilityLabel="닫기" /><View style={[styles.modalCard, { paddingBottom: 36 + sheetInset }]}><View style={styles.modalHeader}><View><Text style={styles.cardEyebrow}>MY PROFILE</Text><Text style={styles.modalTitle} onLongPress={() => { if (!data.profile) setIsReviewLoginOpen(true); }}>내 정보</Text></View><Pressable onPress={() => setIsProfileOpen(false)}><Text style={styles.closeText}>×</Text></Pressable></View>{data.profile ? <><Text style={styles.loggedInLabel}>{data.profile.provider === 'apple' ? 'Apple로 로그인됨' : data.profile.provider === 'review' ? '심사용 계정으로 로그인됨' : '카카오로 로그인됨'}</Text><Text style={styles.loggedInName}>{profileName || '이름을 정해 주세요'}</Text><Text style={styles.modalCopy}>신청 내역과 알림 설정이 내 계정에 저장돼요.</Text><Text style={styles.inputLabel}>홈에서 부를 이름</Text><TextInput value={draftProfileName} onChangeText={setDraftProfileName} placeholder="예: 민지" placeholderTextColor="#a9b4ae" style={styles.input} /><Pressable style={styles.saveButton} onPress={saveProfileName}><Text style={styles.saveButtonText}>이름 저장하기</Text></Pressable>{accountSyncError && <Text style={styles.syncErrorText}>계정 동기화가 안 되고 있어요: {accountSyncError}</Text>}<Pressable style={styles.outlineButton} onPress={logout}><Text style={styles.outlineButtonText}>로그아웃</Text></Pressable><Pressable style={styles.deleteAccountButton} onPress={deleteAccount} disabled={isDeletingAccount}><Text style={styles.deleteAccountText}>{isDeletingAccount ? '계정 삭제 중…' : '계정 삭제'}</Text></Pressable></> : <><Text style={styles.modalCopy}>로그인하면 신청 내역과 알림 설정을 계정에 저장하고 다른 기기에서도 불러올 수 있어요.</Text>{canUseAppleSignIn && <AppleAuthentication.AppleAuthenticationButton buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN} buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK} cornerRadius={11} style={[styles.appleButton, isAppleLoading && styles.appleButtonLoading]} onPress={() => { if (!isAppleLoading) void handleAppleLogin(); }} />}<Pressable style={styles.kakaoButton} disabled={!kakaoNativeAppKey || isKakaoLoading} onPress={() => void handleKakaoLogin()}><View style={styles.kakaoSymbol}><View style={styles.kakaoBubble} /><View style={styles.kakaoTail} /></View><Text style={styles.kakaoButtonText}>{isKakaoLoading ? '로그인 중…' : '카카오로 로그인'}</Text></Pressable>{isReviewLoginOpen && <><Text style={styles.inputLabel}>심사용 아이디</Text><TextInput value={draftReviewId} onChangeText={setDraftReviewId} autoCapitalize="none" autoCorrect={false} placeholderTextColor="#a9b4ae" style={styles.input} /><Text style={styles.inputLabel}>비밀번호</Text><TextInput value={draftReviewPassword} onChangeText={setDraftReviewPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholderTextColor="#a9b4ae" style={styles.input} /><Pressable style={styles.saveButton} disabled={isReviewLoading} onPress={() => void handleReviewLogin()}><Text style={styles.saveButtonText}>{isReviewLoading ? '로그인 중…' : '로그인'}</Text></Pressable></>}<Text style={styles.loginHint}>로그인하지 않고 이름만 저장할 수도 있어요.</Text><Text style={styles.inputLabel}>이름</Text><TextInput value={draftProfileName} onChangeText={setDraftProfileName} placeholder="예: 민지" placeholderTextColor="#a9b4ae" style={styles.input} /><Pressable style={styles.saveButton} onPress={saveProfileName}><Text style={styles.saveButtonText}>이름만 저장하기</Text></Pressable></>}</View>{dialog && <View style={styles.dialogLayer}><CustomDialog dialog={dialog} onDismiss={() => setDialog(null)} /></View>}</KeyboardAvoidingView>
      </SheetModal>

      {dialog && !isAddOpen && !isRankOpen && !isNotificationOpen && !isProfileOpen && <View style={styles.dialogLayer}><CustomDialog dialog={dialog} onDismiss={() => setDialog(null)} /></View>}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvas },
  header: { height: 62, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandLine: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logo: { width: 27, height: 27, borderRadius: 9, backgroundColor: '#4ba989', justifyContent: 'center', alignItems: 'center', transform: [{ rotate: '-7deg' }] },
  logoDot: { width: 9, height: 9, borderRadius: 6, borderWidth: 2, borderColor: '#fff' },
  brand: { color: COLORS.ink, fontSize: 19, fontWeight: '800', letterSpacing: -0.7 },
  notification: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center' },
  profileButton: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#dfeee7', justifyContent: 'center', alignItems: 'center' },
  profileInitial: { color: '#3b8068', fontSize: 16, fontWeight: '800' },
  loggedInLabel: { color: '#4b987e', fontSize: 13, fontWeight: '800', marginTop: 22 },
  loggedInName: { color: COLORS.ink, fontSize: 24, fontWeight: '800', marginTop: 8 },
  // Apple 로그인 버튼과 카카오 버튼은 같은 크기·모서리·글자 크기로 동등하게 보여준다(App Store 심사 지침 4).
  appleButton: { width: '100%', height: 44, marginTop: 14 },
  appleButtonLoading: { opacity: 0.5 },
  kakaoButton: { width: '100%', height: 44, borderRadius: 11, backgroundColor: '#FEE500', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 10 },
  kakaoButtonText: { color: 'rgba(0, 0, 0, 0.85)', fontSize: 16, fontWeight: '600', letterSpacing: -0.2 },
  kakaoSymbol: { width: 16, height: 15, alignItems: 'center' },
  kakaoBubble: { width: 16, height: 13, borderRadius: 8, backgroundColor: '#000' },
  kakaoTail: { position: 'absolute', left: 4, bottom: 0, width: 0, height: 0, borderLeftWidth: 3, borderRightWidth: 3, borderTopWidth: 6, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: '#000', transform: [{ rotate: '20deg' }] },
  syncErrorText: { color: '#c46f5d', fontSize: 12, lineHeight: 18, marginTop: 8 },
  loginHint: { color: '#a0aca5', fontSize: 11, textAlign: 'center', marginTop: 10 },
  outlineButton: { height: 47, borderRadius: 11, borderWidth: 1, borderColor: '#dbe8e0', alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  outlineButtonText: { color: '#568a75', fontSize: 14, fontWeight: '800' },
  deleteAccountButton: { alignSelf: 'center', paddingVertical: 10, paddingHorizontal: 16, marginTop: 8 },
  deleteAccountText: { color: '#c0806f', fontSize: 13, fontWeight: '700', textDecorationLine: 'underline' },
  notificationDot: { position: 'absolute', top: 6, right: 7, width: 6, height: 6, borderRadius: 4, backgroundColor: '#ee9575', borderWidth: 1.5, borderColor: '#fff' },
  greetingBlock: { paddingHorizontal: 22, paddingTop: 12, paddingBottom: 23 },
  dateLabel: { color: '#9aa9a1', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  greeting: { color: COLORS.ink, fontSize: 27, fontWeight: '800', letterSpacing: -1.5, marginTop: 9 },
  star: { color: '#ecad69', fontSize: 19 },
  greetingSub: { color: COLORS.muted, fontSize: 14, marginTop: 7 },
  heroCard: { height: 318, marginHorizontal: 16, borderRadius: 23, backgroundColor: '#def0e8', overflow: 'hidden', position: 'relative' },
  heroContent: { padding: 24, zIndex: 2 },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#4ba989' },
  liveText: { color: '#498e76', fontSize: 12, fontWeight: '800' },
  heroTitle: { color: '#285645', fontSize: 22, fontWeight: '800', letterSpacing: -1, marginTop: 12 },
  heroMeta: { color: '#72a391', fontSize: 12, marginTop: 5 },
  rankLabel: { color: '#73a28f', fontSize: 11, marginTop: 19 },
  rankLine: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 5 },
  heroRank: { color: '#246b57', fontSize: 50, fontWeight: '800', letterSpacing: -5, lineHeight: 57, minWidth: 72 },
  rankUnit: { fontSize: 16, letterSpacing: 0 },
  changeBox: { marginTop: 8, marginLeft: 2 },
  changeText: { color: '#428b72', backgroundColor: '#c8e8db', overflow: 'hidden', borderRadius: 5, paddingHorizontal: 6, paddingVertical: 4, fontSize: 12, fontWeight: '600' },
  changeLabel: { color: '#75a794', fontSize: 10, marginTop: 5 },
  heroEstimate: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 10, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, backgroundColor: 'rgba(255, 255, 255, 0.7)' },
  heroEstimateLabel: { color: '#5d8a79', fontSize: 11, fontWeight: '700' },
  heroEstimateValue: { color: '#246b57', fontSize: 13, fontWeight: '800' },
  detailButton: { marginTop: 12 },
  detailText: { color: '#38856d', fontSize: 12, fontWeight: '800' },
  statusShortcuts: { marginHorizontal: 16, marginTop: 12 },
  statusShortcutWide: { flex: 0, marginTop: 9 },
  statusShortcutRow: { flexDirection: 'row', gap: 9, marginTop: 10 },
  statusShortcut: { flex: 1, minHeight: 70, borderRadius: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e4ece7', paddingHorizontal: 12, paddingVertical: 10, justifyContent: 'center' },
  statusShortcutTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  statusShortcutTitle: { color: '#3e5d50', fontSize: 13, fontWeight: '800' },
  statusShortcutArrow: { color: '#8da599', fontSize: 19, lineHeight: 20 },
  statusShortcutSummary: { color: '#82968b', fontSize: 11, marginTop: 5 },
  breakdownList: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 9 },
  breakdownChip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#f0f7f3', borderRadius: 7, paddingHorizontal: 6, paddingVertical: 4 },
  breakdownChipSelected: { backgroundColor: '#d5eee2' },
  breakdownLabel: { color: '#6b8c7d', fontSize: 11, fontWeight: '700' },
  breakdownCount: { color: '#39836b', fontSize: 11, fontWeight: '800' },
  breakdownPanelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 9 },
  sheetDataPanel: { width: '100%', marginTop: 15, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#edf1ee' },
  vacancyRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#edf1ee' },
  vacancyType: { color: '#587368', fontSize: 12, fontWeight: '600', flex: 1, paddingRight: 12 },
  vacancyCount: { color: '#286f5b', fontSize: 17, fontWeight: '800' },
  vacancyUnit: { color: '#82968b', fontSize: 11, fontWeight: '600' },
  breakdownPanelTitle: { color: '#587368', fontSize: 12, fontWeight: '800' },
  breakdownPanelHint: { color: '#9aaba2', fontSize: 11 },
  typeRow: { flexDirection: 'row', alignItems: 'center', minHeight: 30, gap: 8 },
  typeName: { width: 86, flexDirection: 'row', alignItems: 'center', gap: 4 },
  typeLabel: { color: '#55786a', fontSize: 12, fontWeight: '700' },
  myTypeLabel: { color: '#3c9879', fontSize: 9, fontWeight: '800' },
  typeBarTrack: { flex: 1, height: 7, borderRadius: 5, backgroundColor: '#e5f0ea', overflow: 'hidden' },
  typeBarFill: { height: '100%', borderRadius: 5, backgroundColor: '#72b59b' },
  typeCountBox: { width: 64, alignItems: 'flex-end' },
  typeCount: { color: '#347b65', fontSize: 12, fontWeight: '800', textAlign: 'right' },
  typeMoveOut: { marginTop: 1, color: '#8a948f', fontSize: 10, fontWeight: '600' },
  syncButton: { backgroundColor: '#e0f1e8', borderRadius: 9, paddingHorizontal: 11, paddingVertical: 9 },
  syncButtonText: { color: '#438d75', fontSize: 12, fontWeight: '800' },
  guestCard: { marginHorizontal: 16, marginTop: 8, backgroundColor: '#e6f3ed', borderRadius: 23, padding: 24, alignItems: 'center' },
  guestIcon: { width: 54, height: 54, borderRadius: 19, backgroundColor: '#c9e7da', alignItems: 'center', justifyContent: 'center' },
  guestIconText: { color: '#438d75', fontSize: 26 },
  guestTitle: { color: '#2e5e4e', fontSize: 19, fontWeight: '800', letterSpacing: -0.7, marginTop: 18 },
  guestBody: { color: '#78968a', fontSize: 13, lineHeight: 21, textAlign: 'center', marginTop: 8 },
  onboardingSteps: { alignSelf: 'stretch', marginTop: 18, gap: 10 },
  onboardingStep: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, backgroundColor: 'rgba(255, 255, 255, 0.65)', borderRadius: 13, padding: 12 },
  onboardingNumber: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#3f8a72', alignItems: 'center', justifyContent: 'center' },
  onboardingNumberText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  onboardingCopy: { flex: 1 },
  onboardingTitle: { color: '#2e5e4e', fontSize: 14, fontWeight: '800' },
  onboardingBody: { color: '#6f8d81', fontSize: 12, lineHeight: 18, marginTop: 2 },
  guestButton: { width: '100%', height: 46, borderRadius: 11, backgroundColor: '#f6d900', alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  guestButtonText: { color: '#302e00', fontSize: 13, fontWeight: '800' },
  illustration: { position: 'absolute', right: 0, bottom: 0, width: '52%', height: '69%' },
  sun: { position: 'absolute', width: 82, height: 82, borderRadius: 50, backgroundColor: '#f8d39c', right: 27, top: 2 },
  backHill: { position: 'absolute', width: 210, height: 105, borderRadius: 120, backgroundColor: '#a8d2b7', right: -46, bottom: -32, transform: [{ rotate: '-10deg' }] },
  frontHill: { position: 'absolute', width: 230, height: 83, borderRadius: 120, backgroundColor: '#78b993', right: -58, bottom: -32, transform: [{ rotate: '12deg' }] },
  house: { position: 'absolute', right: 84, bottom: 25, width: 88 },
  roof: { width: 93, height: 31, backgroundColor: '#d68762', borderTopLeftRadius: 48, borderTopRightRadius: 48, transform: [{ skewX: '-18deg' }] },
  houseBody: { width: 68, height: 58, backgroundColor: '#fff1d9', alignSelf: 'center', position: 'relative' },
  window: { position: 'absolute', left: 10, top: 13, width: 20, height: 19, backgroundColor: '#9dd1cb', borderWidth: 3, borderColor: '#fff8e9' },
  door: { position: 'absolute', right: 10, bottom: 0, width: 18, height: 32, borderTopLeftRadius: 9, borderTopRightRadius: 9, backgroundColor: '#8cbe9b' },
  tree: { position: 'absolute', width: 25, height: 25, borderRadius: 20, backgroundColor: '#4d9977' },
  cloud: { position: 'absolute', width: 33, height: 10, borderRadius: 8, backgroundColor: '#f2faed', opacity: 0.8 },
  progressCard: { backgroundColor: '#fff', marginHorizontal: 16, marginTop: 14, borderRadius: 20, padding: 20, borderWidth: 1, borderColor: COLORS.line },
  progressTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  cardEyebrow: { color: '#9aa9a1', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  cardTitle: { color: '#33463e', fontSize: 19, fontWeight: '800', letterSpacing: -0.7, marginTop: 5 },
  progressPercent: { color: '#4c9d82', fontSize: 20, fontWeight: '600' },
  progressRow: { flexDirection: 'row', alignItems: 'center', marginTop: 18, gap: 17 },
  progressStat: { width: 82, height: 82, borderRadius: 18, backgroundColor: '#f1f7f3', alignItems: 'center', justifyContent: 'center' },
  progressFraction: { color: '#347e67', fontSize: 24, fontWeight: '800', letterSpacing: -1 },
  progressStatLabel: { color: '#9aa8a1', fontSize: 11, marginTop: 2 },
  progressCopy: { flex: 1 },
  progressBarTrack: { height: 9, width: '100%', borderRadius: 6, backgroundColor: '#e5f0ea', overflow: 'hidden', marginBottom: 12 },
  progressBarFill: { height: '100%', borderRadius: 6, backgroundColor: '#65b397' },
  progressStrong: { color: '#5e927d', fontSize: 14, fontWeight: '800' },
  progressSub: { color: '#9ba8a1', fontSize: 12, lineHeight: 19, marginTop: 4 },
  checklistLink: { color: '#4b987e', fontSize: 12, fontWeight: '800', marginTop: 12 },
  sectionHeader: { marginTop: 32, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  sectionTitle: { color: '#30433b', fontSize: 19, fontWeight: '800', letterSpacing: -0.8, marginTop: 7 },
  countPill: { color: '#64a78d', backgroundColor: '#e3f2eb', fontSize: 12, fontWeight: '500', paddingHorizontal: 6, paddingVertical: 3, borderRadius: 5 },
  addSmall: { backgroundColor: '#e4f3ec', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 },
  addSmallText: { color: '#438d75', fontSize: 12, fontWeight: '800' },
  applicationList: { gap: 10, paddingHorizontal: 22, paddingVertical: 16 },
  applicationCard: { width: 174, backgroundColor: '#fff', borderRadius: 15, borderWidth: 1, borderColor: COLORS.line, padding: 13 },
  applicationSelected: { borderColor: '#8fcab3', borderWidth: 2, padding: 12 },
  applicationCardHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  editApplicationButton: { paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6, backgroundColor: '#eef7f2' },
  editApplicationText: { color: '#4b987e', fontSize: 11, fontWeight: '800' },
  appIcon: { width: 35, height: 35, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  appInitials: { color: '#5a947e', fontSize: 12, fontWeight: '700' },
  appTitle: { color: '#405149', fontSize: 13, fontWeight: '800', marginTop: 11 },
  appMeta: { color: '#a1ada6', fontSize: 11, marginTop: 5 },
  appRankLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14 },
  appRank: { color: '#32765f', fontSize: 25, fontWeight: '800', letterSpacing: -2 },
  appRankUnit: { fontSize: 11, letterSpacing: 0 },
  upTag: { color: '#4b9b81', backgroundColor: '#edf8f3', fontSize: 11, paddingHorizontal: 4, paddingVertical: 2, borderRadius: 4 },
  sameTag: { color: '#a8b1ab', backgroundColor: '#f2f4f2', fontSize: 10, paddingHorizontal: 4, paddingVertical: 3, borderRadius: 4 },
  appUpdated: { color: '#b0bab4', fontSize: 10, marginTop: 9 },
  lowerHeader: { marginTop: 9, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  taskCount: { color: '#6aa68e', fontSize: 13, fontWeight: '500', marginLeft: 4 },
  moreText: { color: '#6a9b87', fontSize: 12, fontWeight: '800', paddingBottom: 3 },
  eventRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: '#edf1ee' },
  eventRowLast: { borderBottomWidth: 0 },
  eventDday: { minWidth: 52, alignItems: 'center', borderRadius: 8, backgroundColor: '#e4f3ec', paddingVertical: 6, paddingHorizontal: 6 },
  eventDdayText: { color: '#2f7d64', fontSize: 13, fontWeight: '800' },
  eventMeta: { color: '#9aa9a1', fontSize: 12, marginTop: 3 },
  eventMore: { color: '#9aa9a1', fontSize: 12, textAlign: 'center', paddingBottom: 12 },
  eventEmpty: { paddingVertical: 16 },
  eventEmptyText: { color: '#8f9e96', fontSize: 13, lineHeight: 20 },
  taskCard: { marginHorizontal: 16, marginTop: 15, borderRadius: 17, backgroundColor: '#fff', borderWidth: 1, borderColor: COLORS.line, paddingHorizontal: 16 },
  taskRow: { minHeight: 60, paddingVertical: 13, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderBottomColor: '#eff3f0' },
  checkbox: { width: 18, height: 18, borderRadius: 6, borderWidth: 1, borderColor: '#cbd9d0', alignItems: 'center', justifyContent: 'center' },
  checkboxDone: { backgroundColor: '#70b59b', borderColor: '#70b59b' },
  checkMark: { color: '#fff', fontSize: 14, fontWeight: '800' },
  taskText: { flex: 1 },
  taskTitle: { color: '#55645d', fontSize: 13, fontWeight: '700' },
  taskDone: { color: '#aeb7b1', textDecorationLine: 'line-through' },
  taskDetail: { color: '#a7b1ab', fontSize: 11, marginTop: 4 },
  taskDue: { alignSelf: 'flex-start', marginTop: 7, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: '#eef7f2', color: '#3f8a72', fontSize: 11, fontWeight: '800', overflow: 'hidden' },
  taskDueOverdue: { backgroundColor: '#fbebe6', color: '#d47d6c' },
  urgentDot: { width: 6, height: 6, borderRadius: 4, backgroundColor: '#ee9a75' },
  widgetToggle: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16, padding: 14, borderRadius: 12, backgroundColor: '#f4f8f5' },
  widgetToggleCopy: { flex: 1 },
  widgetToggleTitle: { color: '#243b34', fontSize: 14, fontWeight: '800' },
  widgetToggleHint: { color: '#8c9c94', fontSize: 12, marginTop: 3, lineHeight: 17 },
  growthLinks: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 24 },
  growthLinkText: { color: '#6b8c7d', fontSize: 13, fontWeight: '700' },
  growthDivider: { color: '#b5c2bb', fontSize: 13 },
  tipBanner: { marginHorizontal: 16, marginTop: 18, backgroundColor: '#f0f7ee', borderRadius: 15, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  tipCircle: { width: 29, height: 29, borderRadius: 10, backgroundColor: '#dcecdf', alignItems: 'center', justifyContent: 'center' },
  tipSpark: { color: '#5a9d6d', fontSize: 17 },
  tipTitle: { color: '#527662', fontSize: 12, fontWeight: '800' },
  tipBody: { color: '#809188', fontSize: 11, marginTop: 3 },
  chevron: { color: '#89a494', fontSize: 24, fontWeight: '300' },
  chevronDown: { color: '#89a494', fontSize: 19 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end' },
  statusSheetBackdrop: { flex: 1, justifyContent: 'flex-end' },
  statusSheetDismissArea: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  statusSheet: { maxHeight: '82%', backgroundColor: '#fff', borderTopLeftRadius: 25, borderTopRightRadius: 25, paddingHorizontal: 22, paddingTop: 11 },
  sheetHandle: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: '#d5dfd9', marginBottom: 15 },
  sheetComplexName: { color: '#7f9087', fontSize: 12, marginTop: 8 },
  statusSheetScroll: { flexGrow: 0, flexShrink: 1, marginTop: 8 },
  sheetDescription: { color: '#82968b', fontSize: 13, lineHeight: 20, marginTop: 8 },
  sheetRefreshButton: { minHeight: 43, borderRadius: 11, backgroundColor: '#e0f1e8', alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  sheetRefreshText: { color: '#438d75', fontSize: 13, fontWeight: '800' },
  sheetEmpty: { color: '#9aa9a1', fontSize: 13, lineHeight: 20, textAlign: 'center', paddingVertical: 24 },
  sheetFootnote: { color: '#9aaba2', fontSize: 11, lineHeight: 17, marginTop: 12 },
  sheetUpdated: { color: '#a5b2aa', fontSize: 11, marginTop: 10 },
  dialogLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#203b3055', paddingHorizontal: 30, zIndex: 20 },
  dialogBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#203b3055', paddingHorizontal: 30 },
  dialogCard: { width: '100%', borderRadius: 18, backgroundColor: '#fff', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, shadowColor: '#24483a', shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
  dialogIcon: { width: 34, height: 34, borderRadius: 12, backgroundColor: '#e1f2ea', alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  dialogIconError: { backgroundColor: '#fae8e2' },
  dialogIconSuccess: { backgroundColor: '#d9f1e5' },
  dialogIconText: { color: '#3b987b', fontSize: 19, fontWeight: '800' },
  dialogTitle: { color: COLORS.ink, fontSize: 18, fontWeight: '800', textAlign: 'center', marginTop: 12 },
  dialogMessage: { color: '#74857c', fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: 7 },
  dialogActions: { flexDirection: 'row', gap: 8, marginTop: 17 },
  dialogCancelButton: { flex: 1, height: 42, borderRadius: 10, backgroundColor: '#f2f6f3', alignItems: 'center', justifyContent: 'center' },
  dialogCancelText: { color: '#71847a', fontSize: 13, fontWeight: '800' },
  dialogConfirmButton: { flex: 1, height: 42, borderRadius: 10, backgroundColor: '#3b987b', alignItems: 'center', justifyContent: 'center' },
  dialogConfirmDanger: { backgroundColor: '#d98471' },
  dialogConfirmText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  modalCard: { backgroundColor: '#fff', borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 22, paddingTop: 24, paddingBottom: 36 },
  formModalCard: { flexShrink: 1, paddingBottom: 0 },
  formModalScroll: { flexGrow: 0, flexShrink: 1 },
  formModalContent: { paddingBottom: 36 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between' },
  modalTitle: { color: COLORS.ink, fontSize: 23, fontWeight: '800', letterSpacing: -1, marginTop: 7 },
  closeText: { color: '#93a099', fontSize: 28, lineHeight: 28 },
  modalCopy: { color: '#8f9e96', fontSize: 13, lineHeight: 21, marginTop: 14, marginBottom: 12 },
  inputLabel: { color: '#61736a', fontSize: 12, fontWeight: '800', marginTop: 13 },
  input: { height: 44, backgroundColor: '#fbfcfb', borderWidth: 1, borderColor: COLORS.line, borderRadius: 10, paddingHorizontal: 12, color: '#52635b', fontSize: 14, marginTop: 7 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 7 },
  searchInput: { flex: 1, height: 44, backgroundColor: '#fbfcfb', borderWidth: 1, borderColor: COLORS.line, borderRadius: 10, paddingHorizontal: 12, color: '#52635b', fontSize: 14 },
  searchButton: { height: 44, minWidth: 61, borderRadius: 10, backgroundColor: '#e0f1e8', alignItems: 'center', justifyContent: 'center' },
  searchButtonText: { color: '#438d75', fontSize: 13, fontWeight: '800' },
  searchCancelButton: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e4c8c0' },
  searchCancelText: { color: '#c46f5d' },
  searchFeedback: { color: '#5c8976', fontSize: 11, lineHeight: 17, marginTop: 7 },
  searchFeedbackLoading: { color: '#8c9c94' },
  searchFeedbackError: { color: '#d47d6c' },
  searchResults: { maxHeight: 165, marginTop: 8, borderRadius: 11, borderWidth: 1, borderColor: '#dcebe2', backgroundColor: '#f8fbf8' },
  searchResult: { paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#e5efe9' },
  searchResultBadge: { alignSelf: 'flex-start', color: '#3f8a72', backgroundColor: '#e6f3ec', fontSize: 11, fontWeight: '800', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, overflow: 'hidden', marginBottom: 5 },
  searchResultTitle: { color: '#3e5d50', fontSize: 14, fontWeight: '800' },
  searchResultMeta: { color: '#6d8a7c', fontSize: 11, marginTop: 4 },
  searchResultAddress: { color: '#9aa9a1', fontSize: 11, marginTop: 3 },
  searchResultTypes: { color: '#4b987e', fontSize: 11, fontWeight: '700', marginTop: 5 },
  selectedComplexCard: { marginTop: 10, borderRadius: 11, backgroundColor: '#e7f5ed', padding: 12 },
  selectedComplexHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  selectedComplexLabel: { color: '#4b987e', fontSize: 11, fontWeight: '800' },
  changeSelection: { color: '#6b8c7d', fontSize: 11, fontWeight: '700' },
  selectedComplexName: { color: '#315d4c', fontSize: 14, fontWeight: '800', marginTop: 7 },
  selectedComplexMeta: { color: '#6d8a7c', fontSize: 11, marginTop: 4 },
  housingTypeOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  housingTypeChip: { borderWidth: 1, borderColor: '#dcebe2', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 7, backgroundColor: '#f8fbf8' },
  housingTypeChipSelected: { backgroundColor: '#d5eee2', borderColor: '#83c4aa' },
  housingTypeChipText: { color: '#6b8c7d', fontSize: 11, fontWeight: '700' },
  housingTypeChipTextSelected: { color: '#2f7d64' },
  inputDisabled: { backgroundColor: '#f0f4f1', color: '#99a69f' },
  inputError: { borderColor: '#e39a86', backgroundColor: '#fffaf8' },
  inputErrorText: { color: '#d47d6c', fontSize: 11, marginTop: 5 },
  inputHint: { color: '#9aa9a1', fontSize: 11, marginTop: 6 },
  estimatePanel: { marginTop: 12, borderRadius: 12, backgroundColor: '#eef7f2', paddingHorizontal: 14, paddingVertical: 12 },
  estimateText: { color: '#285645', fontSize: 15, fontWeight: '800', marginTop: 6 },
  estimateBasis: { color: '#72a391', fontSize: 11, marginTop: 6, lineHeight: 17 },
  lhLink: { alignSelf: 'flex-start', marginTop: 9 },
  lhLinkText: { color: '#38856d', fontSize: 12, fontWeight: '800' },
  historyHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 19 },
  historyTitle: { color: '#61736a', fontSize: 12, fontWeight: '800' },
  historyManage: { color: '#38856d', fontSize: 12, fontWeight: '800' },
  chartLink: { alignSelf: 'flex-end', marginTop: 8 },
  chartLinkText: { color: '#38856d', fontSize: 12, fontWeight: '800' },
  historyList: { marginTop: 6, backgroundColor: '#f7faf8', borderRadius: 9, paddingHorizontal: 10 },
  historyRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: '#eaf0ec' },
  historyDate: { color: '#9aa9a1', fontSize: 11 },
  historyRank: { color: '#4b927a', fontSize: 12, fontWeight: '800' },
  saveButton: { height: 47, borderRadius: 11, backgroundColor: '#327e67', alignItems: 'center', justifyContent: 'center', marginTop: 22 },
  saveButtonText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  deleteButton: { height: 43, borderRadius: 11, borderWidth: 1, borderColor: '#f0cfc7', alignItems: 'center', justifyContent: 'center', marginTop: 9 },
  deleteButtonText: { color: '#d47d6c', fontSize: 13, fontWeight: '800' },
  notificationList: { maxHeight: 330, marginTop: 18 },
  notificationRow: { flexDirection: 'row', gap: 10, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: '#eff3f0' },
  notificationIcon: { width: 30, height: 30, borderRadius: 10, backgroundColor: '#e1f2ea', alignItems: 'center', justifyContent: 'center' },
  notificationCopy: { flex: 1 },
  notificationTitle: { color: '#4d6258', fontSize: 13, fontWeight: '800' },
  notificationBody: { color: '#8f9e96', fontSize: 12, lineHeight: 19, marginTop: 3 },
  notificationTime: { color: '#b1bbb5', fontSize: 10, marginTop: 5 },
  emptyText: { color: '#9aa9a1', textAlign: 'center', paddingVertical: 35, fontSize: 13 },
});
