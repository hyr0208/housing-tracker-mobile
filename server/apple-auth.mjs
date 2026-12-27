import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const APPLE_ISSUER = 'https://appleid.apple.com';
const bundleId = process.env.APPLE_BUNDLE_ID || 'kr.co.uulab.housingtracker';
// 앱을 처음 출시한 팀과 그 팀의 Sign in with Apple 키. 앱을 개인 팀으로 이전하면서 사용자 ID를 옮길 때 쓴다.
const ORIGINAL_TEAM_ID = process.env.APPLE_TEAM_ID || 'N99FMBQ662';
const ORIGINAL_KEY_ID = process.env.APPLE_ORIGINAL_KEY_ID || '674LCUR5F4';
// 앱을 넘겨받는 팀. 이 팀에서 만든 키(AuthKey_<다른 키 ID>.p8)를 data/에 넣으면 이전 후 작업을 한다.
const TRANSFER_TARGET_TEAM_ID = process.env.APPLE_TRANSFER_TARGET_TEAM_ID || 'VM3A7U37JQ';
const TRANSFER_DONE_FILE = 'apple-transfer-done';
const sessionTtlMs = 365 * 24 * 60 * 60 * 1000;

let appleKeysCache = { keys: [], expiresAt: 0 };

function base64UrlDecode(value) {
  return Buffer.from(value, 'base64url');
}

function base64UrlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

async function fetchAppleKeys(forceRefresh = false) {
  if (!forceRefresh && appleKeysCache.expiresAt > Date.now()) return appleKeysCache.keys;
  const response = await fetch(`${APPLE_ISSUER}/auth/keys`);
  if (!response.ok) throw new Error('Apple 공개 키를 가져오지 못했어요.');
  const { keys } = await response.json();
  appleKeysCache = { keys, expiresAt: Date.now() + 60 * 60 * 1000 };
  return keys;
}

// Apple identity token(JWT)의 서명·발급자·대상·만료를 확인하고 Apple 사용자 ID(sub)를 돌려준다.
export async function verifyAppleIdentityToken(identityToken) {
  const [encodedHeader, encodedPayload, encodedSignature] = String(identityToken || '').split('.');
  if (!encodedHeader || !encodedPayload || !encodedSignature) throw new Error('Apple 로그인 정보가 올바르지 않아요.');

  let header;
  let payload;
  try {
    header = JSON.parse(base64UrlDecode(encodedHeader).toString('utf8'));
    payload = JSON.parse(base64UrlDecode(encodedPayload).toString('utf8'));
  } catch {
    throw new Error('Apple 로그인 정보가 올바르지 않아요.');
  }
  if (header.alg !== 'RS256') throw new Error('지원하지 않는 Apple 토큰 형식이에요.');

  let jwk = (await fetchAppleKeys()).find((key) => key.kid === header.kid);
  if (!jwk) jwk = (await fetchAppleKeys(true)).find((key) => key.kid === header.kid);
  if (!jwk) throw new Error('Apple 토큰 서명 키를 찾지 못했어요.');

  const isValid = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${encodedHeader}.${encodedPayload}`),
    crypto.createPublicKey({ key: jwk, format: 'jwk' }),
    base64UrlDecode(encodedSignature),
  );
  if (!isValid) throw new Error('Apple 토큰 서명이 올바르지 않아요.');
  if (payload.iss !== APPLE_ISSUER) throw new Error('Apple 토큰 발급자가 올바르지 않아요.');
  if (payload.aud !== bundleId) throw new Error('이 앱에서 발급된 Apple 토큰이 아니에요.');
  if (!payload.sub || Number(payload.exp) * 1000 < Date.now()) throw new Error('Apple 로그인이 만료됐어요. 다시 로그인해주세요.');
  return { sub: String(payload.sub), email: payload.email };
}

async function getSessionSecret(stateDir) {
  const secretPath = path.join(stateDir, 'session-secret');
  try {
    return (await fs.readFile(secretPath, 'utf8')).trim();
  } catch {
    // 첫 실행 때 만든 비밀값을 data/에 보관해 컨테이너를 다시 만들어도 기존 로그인이 유지되게 한다.
    const secret = crypto.randomBytes(32).toString('hex');
    await fs.mkdir(stateDir, { recursive: true });
    await fs.writeFile(secretPath, secret, { mode: 0o600 });
    return secret;
  }
}

// 서버 자체 로그인 토큰: 'hts.<payload>.<HMAC 서명>'
export async function createSessionToken(stateDir, userId) {
  const payload = base64UrlJson({ uid: userId, exp: Date.now() + sessionTtlMs });
  const signature = crypto.createHmac('sha256', await getSessionSecret(stateDir)).update(payload).digest('base64url');
  return `hts.${payload}.${signature}`;
}

export async function verifySessionToken(stateDir, token) {
  const [prefix, payload, signature] = String(token || '').split('.');
  if (prefix !== 'hts' || !payload || !signature) return null;
  const expected = crypto.createHmac('sha256', await getSessionSecret(stateDir)).update(payload).digest('base64url');
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  const { uid, exp } = JSON.parse(base64UrlDecode(payload).toString('utf8'));
  return uid && exp > Date.now() ? String(uid) : null;
}

// data/에 Apple에서 내려받은 'AuthKey_<KEY_ID>.p8' 파일들. 처음 팀의 키 ID가 아니면 넘겨받는 팀의 키로 본다.
async function listSignInKeys(stateDir) {
  const files = (await fs.readdir(stateDir).catch(() => [])).filter((name) => /^AuthKey_[A-Z0-9]+\.p8$/.test(name));
  return Promise.all(files.map(async (file) => {
    const keyId = file.slice('AuthKey_'.length, -'.p8'.length);
    return { keyId, teamId: keyId === ORIGINAL_KEY_ID ? ORIGINAL_TEAM_ID : TRANSFER_TARGET_TEAM_ID, privateKey: await fs.readFile(path.join(stateDir, file), 'utf8') };
  }));
}

async function isTransferDone(stateDir) {
  return fs.access(path.join(stateDir, TRANSFER_DONE_FILE)).then(() => true, () => false);
}

// 이전이 끝났으면(넘겨받은 팀 키로 사용자 ID 교환에 성공했으면) 새 팀 키를, 아니면 처음 팀 키를 쓴다.
async function findSignInKey(stateDir) {
  const keys = await listSignInKeys(stateDir);
  const done = await isTransferDone(stateDir);
  return keys.find((key) => key.teamId === (done ? TRANSFER_TARGET_TEAM_ID : ORIGINAL_TEAM_ID)) ?? null;
}

async function createClientSecret(stateDir, key) {
  key ??= await findSignInKey(stateDir);
  if (!key) return null;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64UrlJson({ alg: 'ES256', kid: key.keyId })}.${base64UrlJson({ iss: key.teamId, iat: now, exp: now + 300, aud: APPLE_ISSUER, sub: bundleId })}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${unsigned}.${signature}`;
}

// 로그인 때 받은 authorization code를 refresh token으로 바꿔 둔다. 계정 삭제 시 이 토큰으로 Apple 연결을 해지한다.
export async function exchangeAuthorizationCode(stateDir, authorizationCode) {
  const clientSecret = await createClientSecret(stateDir);
  if (!clientSecret || !authorizationCode) return null;
  const response = await fetch(`${APPLE_ISSUER}/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: bundleId, client_secret: clientSecret, code: authorizationCode, grant_type: 'authorization_code' }),
  });
  if (!response.ok) return null;
  const body = await response.json();
  return body.refresh_token || null;
}

export async function revokeAppleToken(stateDir, refreshToken) {
  const clientSecret = await createClientSecret(stateDir);
  if (!clientSecret || !refreshToken) return false;
  const response = await fetch(`${APPLE_ISSUER}/auth/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: bundleId, client_secret: clientSecret, token: refreshToken, token_type_hint: 'refresh_token' }),
  });
  return response.ok;
}

// ---- 앱을 다른 팀으로 이전할 때 Apple 로그인 사용자 ID 옮기기 ----
// Apple 사용자 ID(sub)는 팀마다 달라서, 이전 전에 처음 팀 키로 '이전용 ID'(transfer_sub)를 받아 두고,
// 이전 후 넘겨받은 팀 키로 그 ID를 새 sub로 바꾼다. 이전 후 60일 안에 해야 한다.
const transferMapFile = 'apple-transfer.json';
const aliasFile = 'apple-alias.json';

async function readJson(stateDir, file) {
  try {
    return JSON.parse(await fs.readFile(path.join(stateDir, file), 'utf8'));
  } catch {
    return {};
  }
}

async function writeJson(stateDir, file, value) {
  await fs.writeFile(path.join(stateDir, file), JSON.stringify(value, null, 2), { mode: 0o600 });
}

async function migrationAccessToken(clientSecret) {
  const response = await fetch(`${APPLE_ISSUER}/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'user.migration', client_id: bundleId, client_secret: clientSecret }),
  });
  if (!response.ok) throw new Error(`Apple 이전용 토큰 발급 실패(${response.status})`);
  return (await response.json()).access_token;
}

async function userMigrationInfo(accessToken, params) {
  const response = await fetch(`${APPLE_ISSUER}/auth/usermigrationinfo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Bearer ${accessToken}` },
    body: new URLSearchParams({ client_id: bundleId, ...params }),
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

/** 새로 로그인한 Apple 사용자 ID를, 이전 전 계정 ID로 바꾼다. 이전 전이면 그대로 둔다. */
export async function resolveAppleUserId(stateDir, userId) {
  const aliases = await readJson(stateDir, aliasFile);
  return aliases[userId] ?? userId;
}

/**
 * 이전 준비와 이전 후 작업을 한 번에 처리한다. 서버가 켜질 때와 정기 확인 때 부른다.
 * - 이전 전: 아직 이전용 ID가 없는 Apple 사용자마다 처음 팀 키로 transfer_sub를 받아 저장한다.
 * - 이전 후: 넘겨받은 팀 키가 data/에 있으면 transfer_sub를 새 sub로 바꿔 별칭으로 저장한다.
 */
export async function runAppleTransferTasks(stateDir, appleUserIds) {
  const keys = await listSignInKeys(stateDir);
  const originalKey = keys.find((key) => key.teamId === ORIGINAL_TEAM_ID);
  const targetKey = keys.find((key) => key.teamId === TRANSFER_TARGET_TEAM_ID);
  const transferMap = await readJson(stateDir, transferMapFile);
  const result = { prepared: 0, migrated: 0, errors: [] };

  const unprepared = appleUserIds.filter((userId) => !transferMap[userId]);
  if (originalKey && unprepared.length > 0 && !(await isTransferDone(stateDir))) {
    try {
      const clientSecret = await createClientSecret(stateDir, originalKey);
      const accessToken = await migrationAccessToken(clientSecret);
      for (const userId of unprepared) {
        const reply = await userMigrationInfo(accessToken, { sub: userId.slice('apple:'.length), target: TRANSFER_TARGET_TEAM_ID, client_secret: clientSecret });
        if (reply.ok && reply.body.transfer_sub) {
          transferMap[userId] = { transferSub: reply.body.transfer_sub, preparedAt: new Date().toISOString() };
          result.prepared += 1;
        } else result.errors.push(`prepare ${reply.status} ${reply.body.error ?? ''}`.trim());
      }
      await writeJson(stateDir, transferMapFile, transferMap);
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error));
    }
  }

  const aliases = await readJson(stateDir, aliasFile);
  const migratedOld = new Set(Object.values(aliases));
  const pending = Object.entries(transferMap).filter(([userId]) => !migratedOld.has(userId));
  if (targetKey && pending.length > 0) {
    try {
      const clientSecret = await createClientSecret(stateDir, targetKey);
      const accessToken = await migrationAccessToken(clientSecret);
      for (const [userId, { transferSub }] of pending) {
        const reply = await userMigrationInfo(accessToken, { transfer_sub: transferSub, client_secret: clientSecret });
        if (reply.ok && reply.body.sub) {
          aliases[`apple:${reply.body.sub}`] = userId;
          result.migrated += 1;
        } else result.errors.push(`migrate ${reply.status} ${reply.body.error ?? ''}`.trim());
      }
      await writeJson(stateDir, aliasFile, aliases);
      // 한 명이라도 옮겨졌으면 이전이 끝난 것이다. 이제부터 로그인 토큰 교환·해지에 새 팀 키를 쓴다.
      if (result.migrated > 0) await fs.writeFile(path.join(stateDir, TRANSFER_DONE_FILE), new Date().toISOString());
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return result;
}

/** 이전 진행 상황(개수만). 사용자 ID나 키는 내보내지 않는다. */
export async function appleTransferStatus(stateDir, appleUserIds) {
  const keys = await listSignInKeys(stateDir);
  const transferMap = await readJson(stateDir, transferMapFile);
  const aliases = await readJson(stateDir, aliasFile);
  return {
    appleUsers: appleUserIds.length,
    prepared: appleUserIds.filter((userId) => transferMap[userId]).length,
    migrated: Object.keys(aliases).length,
    hasOriginalKey: keys.some((key) => key.teamId === ORIGINAL_TEAM_ID),
    hasTargetKey: keys.some((key) => key.teamId === TRANSFER_TARGET_TEAM_ID),
    transferDone: await isTransferDone(stateDir),
    targetTeamId: TRANSFER_TARGET_TEAM_ID,
  };
}
