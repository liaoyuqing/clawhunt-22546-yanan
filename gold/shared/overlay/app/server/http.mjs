import { errorResult, getTtlSeconds, isoNow, randomId, sha256hex, verifyPassword } from './db.mjs';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const SESSION_COOKIE = 'yanan_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function json(data, status, extraHeaders) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: Object.assign({}, JSON_HEADERS, extraHeaders || {}) });
}
function errorResponse(result, replay) {
  const headers = replay ? { 'x-idempotent-replay': 'true' } : undefined;
  return json(result.body, result.status, headers);
}
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
function requestToken(request) {
  const header = request.headers.get('x-yanan-session');
  if (header) return header.trim();
  const cookies = parseCookies(request.headers.get('cookie'));
  return cookies[SESSION_COOKIE] || '';
}
async function readJson(request) {
  try {
    const text = await request.text();
    if (!text) return {};
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch (err) { return null; }
}
async function authenticate(request, env) {
  const token = requestToken(request);
  if (!token) return null;
  const row = await env.DB.prepare('SELECT s.username, s.expires_at, u.display_name, u.role, u.station_ids FROM sessions s JOIN staff u ON u.username = s.username WHERE s.token_hash = ?').bind(sha256hex(token)).first();
  if (!row || row.expires_at <= Date.now()) return null;
  return { username: row.username, displayName: row.display_name, role: row.role, stationIds: JSON.parse(row.station_ids || '[]') };
}
function publicUser(user) {
  return { username: user.username, displayName: user.displayName, role: user.role, stationIds: user.stationIds || [] };
}
async function handleLogin(request, env) {
  const body = await readJson(request);
  if (!body || typeof body.username !== 'string' || typeof body.password !== 'string' || !body.username || !body.password) {
    return errorResponse(errorResult(400, 'VALIDATION_ERROR', '账号和密码必填'));
  }
  const row = await env.DB.prepare('SELECT username, password_hash, display_name, role, station_ids FROM staff WHERE username = ?').bind(body.username).first();
  if (!row || !verifyPassword(body.password, row.password_hash)) {
    return errorResponse(errorResult(401, 'INVALID_CREDENTIALS', '账号或密码错误'));
  }
  const token = randomId('st_', 24);
  const expiresAt = Date.now() + SESSION_TTL_MS;
  await env.DB.prepare('INSERT INTO sessions (token_hash, username, expires_at) VALUES (?,?,?)').bind(sha256hex(token), row.username, expiresAt).run();
  const user = { username: row.username, displayName: row.display_name, role: row.role, stationIds: JSON.parse(row.station_ids || '[]') };
  return json({ user: user, sessionToken: token }, 200, { 'set-cookie': SESSION_COOKIE + '=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + Math.floor(SESSION_TTL_MS / 1000) });
}
async function handleLogout(request, env) {
  const token = requestToken(request);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(sha256hex(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': SESSION_COOKIE + '=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
}
function readIdempotencyKey(request) {
  const key = request.headers.get('idempotency-key');
  if (!key) return { error: errorResult(400, 'IDEMPOTENCY_KEY_REQUIRED', '缺少 Idempotency-Key 请求头') };
  const trimmed = key.trim();
  if (trimmed.length < 1 || trimmed.length > 128 || /\s/.test(trimmed)) return { error: errorResult(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key 不合规') };
  return { key: trimmed };
}

export async function route(request, env, store) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const user = await authenticate(request, env);

  if (path === '/api/health' && method === 'GET') {
    return json({ ok: true, name: 'yanan', version: '2.0.0', serverTime: isoNow(), holdTtlSeconds: await getTtlSeconds(env.DB) });
  }
  if (path === '/api/auth/login' && method === 'POST') return handleLogin(request, env);
  if (path === '/api/auth/logout' && method === 'POST') return handleLogout(request, env);
  if (path === '/api/auth/me' && method === 'GET') {
    if (!user) return errorResponse(errorResult(401, 'UNAUTHENTICATED', '请先登录'));
    return json({ user: publicUser(user) });
  }
  if (path === '/api/stations' && method === 'GET') {
    const filter = {
      district: url.searchParams.get('district') || '',
      status: url.searchParams.get('status') || '',
      accessibleOnly: ['1', 'true'].includes(url.searchParams.get('accessible') || '')
    };
    const stations = await store.listStations(filter);
    return json({ serverTime: isoNow(), stations: stations });
  }
  if (path === '/api/holds' && method === 'POST') {
    const keyInfo = readIdempotencyKey(request);
    if (keyInfo.error) return errorResponse(keyInfo.error);
    const body = await readJson(request);
    if (!body) return errorResponse(errorResult(400, 'VALIDATION_ERROR', '请求体须为 JSON 对象'));
    const result = await store.createHold(keyInfo.key, body);
    return errorResponse(result, result.replay);
  }
  if (path === '/api/holds' && method !== 'POST') return errorResponse(errorResult(405, 'METHOD_NOT_ALLOWED', '方法不支持'));
  const holdGet = /^\/api\/holds\/([^/]+)$/.exec(path);
  if (holdGet && method === 'GET') {
    const result = await store.getHold(decodeURIComponent(holdGet[1]), { token: url.searchParams.get('token') || '', user: user });
    return errorResponse(result);
  }
  const holdCancel = /^\/api\/holds\/([^/]+)\/cancel$/.exec(path);
  if (holdCancel && method === 'POST') {
    const keyInfo = readIdempotencyKey(request);
    if (keyInfo.error) return errorResponse(keyInfo.error);
    const body = await readJson(request);
    if (!body) return errorResponse(errorResult(400, 'VALIDATION_ERROR', '请求体须为 JSON 对象'));
    const result = await store.cancelHold(decodeURIComponent(holdCancel[1]), keyInfo.key, body, user);
    return errorResponse(result, result.replay);
  }
  const waitlistGet = /^\/api\/waitlist\/([^/]+)$/.exec(path);
  if (waitlistGet && method === 'GET') {
    const result = await store.getWaitlist(decodeURIComponent(waitlistGet[1]), { token: url.searchParams.get('token') || '', user: user });
    return errorResponse(result);
  }
  if (path === '/api/board' && method === 'GET') {
    if (!user) return errorResponse(errorResult(401, 'UNAUTHENTICATED', '请先登录'));
    const result = await store.board(user, url.searchParams.get('stationId') || '');
    return errorResponse(result);
  }
  if (path === '/api/visits' && method === 'POST') {
    if (!user) return errorResponse(errorResult(401, 'UNAUTHENTICATED', '请先登录'));
    const keyInfo = readIdempotencyKey(request);
    if (keyInfo.error) return errorResponse(keyInfo.error);
    const body = await readJson(request);
    if (!body) return errorResponse(errorResult(400, 'VALIDATION_ERROR', '请求体须为 JSON 对象'));
    const result = await store.createWalkin(keyInfo.key, body, user);
    return errorResponse(result, result.replay);
  }
  const visitCancel = /^\/api\/visits\/([^/]+)\/cancel$/.exec(path);
  if (visitCancel && method === 'POST') {
    if (!user) return errorResponse(errorResult(401, 'UNAUTHENTICATED', '请先登录'));
    const keyInfo = readIdempotencyKey(request);
    if (keyInfo.error) return errorResponse(keyInfo.error);
    const body = await readJson(request);
    if (!body) return errorResponse(errorResult(400, 'VALIDATION_ERROR', '请求体须为 JSON 对象'));
    const result = await store.cancelVisit(decodeURIComponent(visitCancel[1]), keyInfo.key, body, user);
    return errorResponse(result, result.replay);
  }
  if (path === '/api/checkins' && method === 'POST') {
    if (!user) return errorResponse(errorResult(401, 'UNAUTHENTICATED', '请先登录'));
    const keyInfo = readIdempotencyKey(request);
    if (keyInfo.error) return errorResponse(keyInfo.error);
    const body = await readJson(request);
    if (!body) return errorResponse(errorResult(400, 'VALIDATION_ERROR', '请求体须为 JSON 对象'));
    const result = await store.checkin(keyInfo.key, body, user);
    return errorResponse(result, result.replay);
  }
  if (path === '/api/audit') {
    if (method !== 'GET') return errorResponse(errorResult(405, 'METHOD_NOT_ALLOWED', '审计记录只允许读取与追加'));
    if (!user) return errorResponse(errorResult(401, 'UNAUTHENTICATED', '请先登录'));
    const result = await store.listAudit(user, {
      stationId: url.searchParams.get('stationId') || '',
      afterSeq: Number(url.searchParams.get('afterSeq') || 0),
      limit: Number(url.searchParams.get('limit') || 200)
    });
    return errorResponse(result);
  }
  if (path === '/api/conflicts' && method === 'GET') {
    if (!user) return errorResponse(errorResult(401, 'UNAUTHENTICATED', '请先登录'));
    const result = await store.listConflicts(user, { stationId: url.searchParams.get('stationId') || '' });
    return errorResponse(result);
  }
  if (path === '/api/notifications' && method === 'GET') {
    if (!user) return errorResponse(errorResult(401, 'UNAUTHENTICATED', '请先登录'));
    const result = await store.listNotifications(user, { stationId: url.searchParams.get('stationId') || '', zoneId: url.searchParams.get('zoneId') || '' });
    return errorResponse(result);
  }
  return errorResponse(errorResult(404, 'NOT_FOUND', '接口不存在'));
}
