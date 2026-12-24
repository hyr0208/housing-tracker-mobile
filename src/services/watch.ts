import type { WatchedComplex } from '@/data/storage';

const syncServerUrl = (process.env.EXPO_PUBLIC_SYNC_SERVER_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');

// 서버는 등록 ID마다 푸시 토큰 하나로 알린다. 같은 단지를 여러 기기에서 지켜봐도 겹치지 않게 토큰 끝자리를 붙인다.
function serverIdOf(complexId: string, pushToken: string) {
  return `watch-${complexId}-${pushToken.replace(/\W/g, '').slice(-16)}`;
}

export type WatchSyncResult = { totalWait: number; previousWait?: number; checkedAt: string };

/**
 * 지켜보는 단지를 서버에 등록하고 지금 대기인원을 받아온다. 서버는 한 시간마다 다시 확인해 바뀌면 푸시를 보낸다.
 * 알림 권한이 없어 토큰이 없으면 서버에 등록하지 않고, 앱에서만 대기현황 목록 값으로 보여준다.
 */
export async function syncWatchedComplex(complex: WatchedComplex, pushToken?: string): Promise<WatchSyncResult | null> {
  if (!pushToken) return null;
  try {
    const response = await fetch(`${syncServerUrl}/api/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: serverIdOf(complex.id, pushToken),
        watch: true,
        hsmpSn: complex.id,
        complexName: complex.complexName,
        brtcCode: complex.brtcCode,
        suplyTy: complex.supplyType,
        pushToken,
      }),
    });
    const body = await response.json().catch(() => ({})) as { status?: string; publicWaitCount?: number; previousWaitCount?: number };
    if (!response.ok || body.status !== 'synced' || typeof body.publicWaitCount !== 'number') return null;
    return { totalWait: body.publicWaitCount, previousWait: body.previousWaitCount, checkedAt: new Date().toISOString() };
  } catch {
    return null;
  }
}

export async function unwatchComplex(complexId: string, pushToken?: string) {
  if (!pushToken) return;
  try {
    await fetch(`${syncServerUrl}/api/applications/unregister`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: serverIdOf(complexId, pushToken) }),
    });
  } catch {
    // 서버에서 못 지워도 앱에서는 지운다. 다음에 다시 지켜보면 같은 ID로 덮어쓴다.
  }
}
