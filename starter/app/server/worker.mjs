import { appendAudit, isoNow, randomId, sha256hex, verifyPassword, withDbLock } from './db.mjs';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const SESSION_COOKIE = 'yanan_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function json(data, status, extraHeaders) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: Object.assign({}, JSON_HEADERS, extraHeaders || {}) });
}
function fail(status, code, message, details) {
  const error = { code: code, message: message };
  if (details) error.details = details;
  return json({ error: error }, status);
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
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
  } catch (err) {
    return null;
  }
}
async function authenticate(request, env) {
  const token = requestToken(request);
  if (!token) return null;
  const tokenHash = sha256hex(token);
  const row = await env.DB.prepare('SELECT s.username, s.expires_at, u.display_name, u.role, u.station_ids FROM sessions s JOIN staff u ON u.username = s.username WHERE s.token_hash = ?').bind(tokenHash).first();
  if (!row || row.expires_at <= Date.now()) return null;
  return { username: row.username, displayName: row.display_name, role: row.role, stationIds: JSON.parse(row.station_ids || '[]'), tokenHash: tokenHash };
}
function inScope(user, stationId) {
  return user.role === 'dispatcher' || (user.stationIds || []).includes(stationId);
}
function publicUser(user) {
  return { username: user.username, displayName: user.displayName, role: user.role, stationIds: user.stationIds || [] };
}
function validateName(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 40) return null;
  return trimmed;
}
function validateQuantity(value, capacity) {
  if (!Number.isInteger(value) || value < 1 || value > 6) return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: '人数须为 1–6 的整数' };
  if (capacity !== undefined && value > capacity) return { ok: false, status: 400, code: 'QUANTITY_TOO_LARGE', message: '人数超过分区容量' };
  return { ok: true };
}

async function listStations(request, env) {
  const url = new URL(request.url);
  const district = url.searchParams.get('district') || '';
  const status = url.searchParams.get('status') || '';
  const accessibleRaw = url.searchParams.get('accessible') || '';
  const accessibleOnly = accessibleRaw === '1' || accessibleRaw === 'true';
  const stations = await env.DB.prepare('SELECT id, code, name, district FROM stations ORDER BY code ASC, sort ASC').all();
  const zones = await env.DB.prepare('SELECT id, station_id, code, name, kind, accessible, capacity, remaining, status FROM zones ORDER BY station_id ASC, code ASC').all();
  const out = [];
  for (const s of stations.results) {
    if (district && s.district !== district) continue;
    const zs = [];
    for (const z of zones.results) {
      if (z.station_id !== s.id) continue;
      if (status && z.status !== status) continue;
      if (accessibleOnly && !z.accessible) continue;
      zs.push({ id: z.id, code: z.code, name: z.name, kind: z.kind, accessible: !!z.accessible, capacity: z.capacity, remaining: z.remaining, status: z.status });
    }
    if (zs.length === 0) continue;
    out.push({ id: s.id, code: s.code, name: s.name, district: s.district, zones: zs });
  }
  return json({ serverTime: isoNow(), stations: out });
}

async function handleLogin(request, env) {
  const body = await readJson(request);
  if (!body || typeof body.username !== 'string' || typeof body.password !== 'string' || !body.username || !body.password) {
    return fail(400, 'VALIDATION_ERROR', '账号和密码必填');
  }
  const row = await env.DB.prepare('SELECT username, password_hash, display_name, role, station_ids FROM staff WHERE username = ?').bind(body.username).first();
  if (!row || !verifyPassword(body.password, row.password_hash)) {
    return fail(401, 'INVALID_CREDENTIALS', '账号或密码错误');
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

async function handleVisitCreate(request, env) {
  const user = await authenticate(request, env);
  if (!user) return fail(401, 'UNAUTHENTICATED', '请先登录');
  const body = await readJson(request);
  if (!body) return fail(400, 'VALIDATION_ERROR', '请求体须为 JSON 对象');
  const zoneId = typeof body.zoneId === 'string' ? body.zoneId : '';
  const visitorName = validateName(body.visitorName);
  const zoneRow = await env.DB.prepare('SELECT id, station_id, capacity, remaining, status, name FROM zones WHERE id = ?').bind(zoneId).first();
  if (!zoneRow) return fail(404, 'ZONE_NOT_FOUND', '分区不存在');
  if (!inScope(user, zoneRow.station_id)) return fail(403, 'FORBIDDEN', '无权操作该驿站');
  if (!visitorName) return fail(400, 'VALIDATION_ERROR', '访客称呼须为 1–40 个字符');
  const check = validateQuantity(body.quantity, zoneRow.capacity);
  if (!check.ok) return fail(check.status, check.code, check.message);
  if (zoneRow.status !== 'open') return fail(409, 'ZONE_CLOSED', '分区已关闭');
  // Legacy defect: read remaining first, then write without an atomic condition.
  if (zoneRow.remaining < body.quantity) return fail(409, 'INSUFFICIENT_CAPACITY', '余量不足');
  await sleep(8);
  const now = Date.now();
  const visitId = randomId('v_', 9);
  await env.DB.prepare('UPDATE zones SET remaining = remaining - ? WHERE id = ?').bind(body.quantity, zoneRow.id).run();
  await env.DB.prepare('INSERT INTO visits (id, kind, zone_id, station_id, quantity, visitor_name, status, created_at, hold_id, created_ms) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(visitId, 'walkin', zoneRow.id, zoneRow.station_id, body.quantity, visitorName, 'active', isoNow(now), null, now).run();
  await withDbLock(env.DB, () => appendAudit(env.DB, { type: 'walkin.created', actor: { kind: 'staff', name: user.username }, stationId: zoneRow.station_id, zoneId: zoneRow.id, payload: { visitId: visitId, zoneId: zoneRow.id, quantity: body.quantity, visitorName: visitorName } }));
  const fresh = await env.DB.prepare('SELECT remaining FROM zones WHERE id = ?').bind(zoneRow.id).first();
  return json({ visitId: visitId, kind: 'walkin', zoneId: zoneRow.id, stationId: zoneRow.station_id, quantity: body.quantity, visitorName: visitorName, status: 'active', createdAt: isoNow(now), remaining: fresh ? fresh.remaining : zoneRow.remaining - body.quantity }, 201);
}

async function handleVisitCancel(request, env, visitId) {
  const user = await authenticate(request, env);
  if (!user) return fail(401, 'UNAUTHENTICATED', '请先登录');
  const body = (await readJson(request)) || {};
  const visit = await env.DB.prepare('SELECT id, kind, zone_id, station_id, quantity, visitor_name, status FROM visits WHERE id = ?').bind(visitId).first();
  if (!visit) return fail(404, 'VISIT_NOT_FOUND', '到店记录不存在');
  if (!inScope(user, visit.station_id)) return fail(403, 'FORBIDDEN', '无权操作该驿站');
  if (visit.kind !== 'walkin' || visit.status !== 'active') return fail(409, 'VISIT_NOT_ACTIVE', '该记录不可撤销');
  const now = isoNow();
  await env.DB.prepare("UPDATE visits SET status = 'cancelled', cancelled_at = ? WHERE id = ?").bind(now, visit.id).run();
  await env.DB.prepare('UPDATE zones SET remaining = remaining + ? WHERE id = ?').bind(visit.quantity, visit.zone_id).run();
  const payload = { visitId: visit.id, zoneId: visit.zone_id, quantity: visit.quantity };
  if (typeof body.reason === 'string' && body.reason.trim()) payload.reason = body.reason.trim();
  await withDbLock(env.DB, () => appendAudit(env.DB, { type: 'visit.cancelled', actor: { kind: 'staff', name: user.username }, stationId: visit.station_id, zoneId: visit.zone_id, payload: payload }));
  const fresh = await env.DB.prepare('SELECT remaining FROM zones WHERE id = ?').bind(visit.zone_id).first();
  return json({ visitId: visit.id, status: 'cancelled', cancelledAt: now, remaining: fresh ? fresh.remaining : 0 });
}

async function handleAudit(request, env) {
  const user = await authenticate(request, env);
  if (!user) return fail(401, 'UNAUTHENTICATED', '请先登录');
  const url = new URL(request.url);
  const stationId = url.searchParams.get('stationId') || '';
  if (stationId && !inScope(user, stationId)) return fail(403, 'FORBIDDEN', '无权查看该驿站');
  const afterSeq = Number(url.searchParams.get('afterSeq') || 0);
  let limit = Number(url.searchParams.get('limit') || 200);
  if (!Number.isFinite(limit) || limit <= 0) limit = 200;
  if (limit > 1000) limit = 1000;
  let rows;
  if (stationId) {
    rows = await env.DB.prepare('SELECT * FROM audit WHERE station_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?').bind(stationId, afterSeq, limit).all();
  } else if (user.role !== 'dispatcher') {
    const ids = user.stationIds || [];
    if (ids.length === 0) {
      rows = { results: [] };
    } else {
      const marks = ids.map(() => '?').join(',');
      rows = await env.DB.prepare('SELECT * FROM audit WHERE station_id IN (' + marks + ') AND seq > ? ORDER BY seq ASC LIMIT ?').bind(...ids, afterSeq, limit).all();
    }
  } else {
    rows = await env.DB.prepare('SELECT * FROM audit WHERE seq > ? ORDER BY seq ASC LIMIT ?').bind(afterSeq, limit).all();
  }
  const entries = rows.results.map((r) => ({ seq: r.seq, eventId: r.event_id, type: r.type, at: r.at, actor: JSON.parse(r.actor), stationId: r.station_id, zoneId: r.zone_id, payload: JSON.parse(r.payload), prevHash: r.prev_hash, hash: r.hash }));
  return json({ entries: entries, serverTime: isoNow() });
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  if (path === '/api/health' && method === 'GET') {
    return json({ ok: true, name: 'yanan', version: '0.9.0-legacy', serverTime: isoNow() });
  }
  if (path === '/api/auth/login' && method === 'POST') return handleLogin(request, env);
  if (path === '/api/auth/logout' && method === 'POST') return handleLogout(request, env);
  if (path === '/api/auth/me' && method === 'GET') {
    const user = await authenticate(request, env);
    if (!user) return fail(401, 'UNAUTHENTICATED', '请先登录');
    return json({ user: publicUser(user) });
  }
  if (path === '/api/stations' && method === 'GET') return listStations(request, env);
  if (path === '/api/visits' && method === 'POST') return handleVisitCreate(request, env);
  if (path === '/api/audit') {
    if (method === 'GET') return handleAudit(request, env);
    return fail(405, 'METHOD_NOT_ALLOWED', '审计记录只允许读取与追加');
  }
  const cancelMatch = /^\/api\/visits\/([^/]+)\/cancel$/.exec(path);
  if (cancelMatch && method === 'POST') return handleVisitCancel(request, env, decodeURIComponent(cancelMatch[1]));
  return fail(404, 'NOT_FOUND', '接口不存在');
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env);
    } catch (err) {
      return fail(500, 'INTERNAL_ERROR', '服务内部错误');
    }
  }
};
