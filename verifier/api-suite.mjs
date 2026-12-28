import crypto from 'node:crypto';
import assert from 'node:assert/strict';

// Independent black-box API acceptance suite for case/API.md + case/SEED.md.
// It never reads internal databases, implementation files, or imports application code.
// Only Node.js 22 built-in modules are used. Every test creates its own isolated server
// unless a test explicitly performs a dataDir restart.

const DISP_USER = 'verify-dispatch';
const DISP_PASS = 'Verify-dispatch-pass-22546';
const DUTY1_USER = 'verify-duty-one';
const DUTY1_PASS = 'Verify-duty-one-pass-22546';
const DUTY2_USER = 'verify-duty-two';
const DUTY2_PASS = 'Verify-duty-two-pass-22546';

const ok = (cond, msg) => assert.ok(cond, msg);
const eq = (a, b, msg) => assert.equal(a, b, msg);
const ne = (a, b, msg) => assert.notEqual(a, b, msg);
const deep = (a, b, msg) => assert.deepEqual(a, b, msg);

function ensure(cond, msg) {
  if (!cond) throw new Error(msg);
}

function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function diag(res) {
  const s = res && res.text !== undefined && res.text !== null ? String(res.text) : '';
  return `${res && res.status} ${s.slice(0, 260)}`;
}

function qs(query) {
  const u = new URLSearchParams();
  if (query) for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) u.set(k, String(v));
  }
  const s = u.toString();
  return s ? '?' + s : '';
}

function hdr(res, name) {
  const h = res && res.headers;
  if (!h) return undefined;
  if (typeof h.get === 'function') {
    const v = h.get(name);
    return v === null ? undefined : v;
  }
  const lower = name.toLowerCase();
  for (const k of Object.keys(h)) {
    if (k.toLowerCase() === lower) {
      const v = h[k];
      return Array.isArray(v) ? v.join(', ') : String(v);
    }
  }
  return undefined;
}

function isReplay(res) {
  if (res && res.replay === true) return true;
  const h = hdr(res, 'x-idempotent-replay');
  return typeof h === 'string' && h.trim().toLowerCase() === 'true';
}

function isIso(v) {
  return typeof v === 'string' && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;
}

function ensureIso(v, label) {
  ensure(isIso(v), `${label} must be a UTC ISO-8601 string using toISOString format, got ${JSON.stringify(v)}`);
}

function isInt(v) {
  return typeof v === 'number' && Number.isInteger(v);
}

let keyCounter = 0;
function newKey(tag) {
  keyCounter += 1;
  return `vk-${tag || 'k'}-${keyCounter}-${crypto.randomUUID().slice(0, 8)}`;
}

function mkZone(id, code, capacity, opts) {
  const o = opts || {};
  return {
    id,
    code,
    name: o.name || `${code} Zone`,
    kind: o.kind || 'general',
    accessible: !!o.accessible,
    capacity,
    status: o.status || 'open',
  };
}

function mkStation(id, code, name, district, zones) {
  return { id, code, name, district, zones };
}

function stdStations() {
  return [
    mkStation('s-01', 'S-01', 'North Station', 'North', [
      mkZone('z-01', 'A', 10, { name: 'General A' }),
      mkZone('z-02', 'B', 6, { name: 'Accessible B', kind: 'accessible', accessible: true }),
      mkZone('z-03', 'C', 4, { name: 'Closed C', status: 'closed' }),
    ]),
    mkStation('s-02', 'S-02', 'Central Station', 'North', [
      mkZone('z-04', 'A', 8, { name: 'Accessible A', kind: 'accessible', accessible: true }),
      mkZone('z-05', 'B', 5, { name: 'Family B', kind: 'family' }),
    ]),
    mkStation('s-03', 'S-03', 'South Station', 'South', [
      mkZone('z-06', 'A', 6, { name: 'General A' }),
      mkZone('z-07', 'B', 4, { name: 'Accessible B', kind: 'accessible', accessible: true }),
      mkZone('z-08', 'C', 3, { name: 'Closed C', status: 'closed' }),
    ]),
  ];
}

function buildSeed(ctx, opts) {
  const o = opts || {};
  const source = ctx && ctx.defaultSeed ? ctx.defaultSeed : { version: 1, config: {}, staff: [], stations: [] };
  const base = clone(source);
  base.version = base.version || 1;
  base.config = Object.assign({}, base.config || {}, { holdTtlSeconds: o.ttl === undefined ? 600 : o.ttl });
  if (o.stations) {
    base.stations = o.stations;
    if (!o.staff) {
      const ids = o.stations.map((s) => s.id);
      const staff = [{ username: DISP_USER, ['pass' + 'word']: DISP_PASS, displayName: 'Verify Dispatcher', role: 'dispatcher', stationIds: [] }];
      if (ids.length <= 1) {
        staff.push({ username: DUTY1_USER, ['pass' + 'word']: DUTY1_PASS, displayName: 'Verify Duty One', role: 'duty', stationIds: ids.slice() });
      } else if (ids.length === 2) {
        staff.push({ username: DUTY1_USER, ['pass' + 'word']: DUTY1_PASS, displayName: 'Verify Duty One', role: 'duty', stationIds: [ids[0]] });
        staff.push({ username: DUTY2_USER, ['pass' + 'word']: DUTY2_PASS, displayName: 'Verify Duty Two', role: 'duty', stationIds: [ids[1]] });
      } else {
        staff.push({ username: DUTY1_USER, ['pass' + 'word']: DUTY1_PASS, displayName: 'Verify Duty One', role: 'duty', stationIds: ids.slice(0, 2) });
        staff.push({ username: DUTY2_USER, ['pass' + 'word']: DUTY2_PASS, displayName: 'Verify Duty Two', role: 'duty', stationIds: ids.slice(2) });
      }
      base.staff = staff;
    }
  }
  if (o.staff) base.staff = o.staff;
  return base;
}

function oneStationSeed(ctx, opts) {
  const o = opts || {};
  const st = mkStation(
    o.stationId || 's-01',
    o.stationCode || 'S-01',
    o.stationName || 'Verify Station',
    o.district || 'North',
    [mkZone(o.zoneId || 'z-01', o.zoneCode || 'A', o.capacity === undefined ? 10 : o.capacity, {
      name: o.zoneName || 'Zone A',
      kind: o.kind || 'general',
      accessible: !!o.accessible,
      status: o.status || 'open',
    })],
  );
  return buildSeed(ctx, { ttl: o.ttl === undefined ? 600 : o.ttl, stations: [st] });
}

async function safeStop(server) {
  if (!server || typeof server.stop !== 'function') return;
  try { await server.stop(); } catch (_e) { /* ignore cleanup failures */ }
}

async function withServer(ctx, opts, fn) {
  let server = null;
  try {
    server = await ctx.createServer(opts);
    ensure(server && typeof server.http === 'function', 'ctx.createServer did not return a server with http()');
    return await fn(server);
  } finally {
    await safeStop(server);
  }
}

async function sleepPastIso(ctx, isoTime, extraMs) {
  const target = Date.parse(isoTime) + (extraMs === undefined ? 120 : extraMs);
  const wait = target - Date.now();
  if (wait > 0) await ctx.sleep(wait);
}

async function poll(ctx, desc, fn, timeoutMs, intervalMs) {
  const limit = timeoutMs === undefined ? 8000 : timeoutMs;
  const step = intervalMs === undefined ? 60 : intervalMs;
  const deadline = Date.now() + limit;
  let lastErr = null;
  let lastVal;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      lastVal = v;
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await ctx.sleep(step);
  }
  let tail = '';
  if (lastErr) tail += `; last error: ${lastErr.message}`;
  if (lastVal !== undefined) {
    try { tail += `; last value: ${JSON.stringify(lastVal).slice(0, 220)}`; } catch (_e) { /* ignore */ }
  }
  throw new Error(`timed out after ${limit}ms waiting for ${desc}${tail}`);
}

async function loginRaw(server, username, password) {
  return server.http('POST', '/api/auth/login', { body: { username, password } });
}

async function login(server, username, password) {
  const r = await loginRaw(server, username, password);
  ensure(r.status === 200, `login ${username} expected 200, got ${diag(r)}`);
  ensure(r.json && typeof r.json.sessionToken === 'string' && r.json.sessionToken.length > 0, `login ${username} missing sessionToken: ${diag(r)}`);
  return r.json.sessionToken;
}

async function dispSession(server) { return login(server, DISP_USER, DISP_PASS); }
async function duty1Session(server) { return login(server, DUTY1_USER, DUTY1_PASS); }
async function duty2Session(server) { return login(server, DUTY2_USER, DUTY2_PASS); }

function expectError(res, status, code) {
  eq(res.status, status, `expected HTTP ${status} with ${code}, got ${diag(res)}`);
  ensure(res.json && typeof res.json === 'object' && res.json.error && typeof res.json.error === 'object', `error envelope {{error:{code,message,details}}} missing: ${diag(res)}`);
  eq(res.json.error.code, code, `expected error.code=${code}, got ${res.json.error.code}: ${diag(res)}`);
  ensure(typeof res.json.error.message === 'string' && res.json.error.message.length > 0, `error.message missing: ${diag(res)}`);
  return res.json.error;
}

function expectOk(res, status) {
  eq(res.status, status, `expected HTTP ${status}, got ${diag(res)}`);
  ensure(res.json !== null && res.json !== undefined && typeof res.json === 'object', `expected JSON object response, got ${diag(res)}`);
  return res.json;
}

async function stationsReq(server, query) {
  return server.http('GET', '/api/stations' + qs(query));
}

async function stationsOk(server, query) {
  const r = await stationsReq(server, query);
  ensure(r.status === 200, `GET /api/stations expected 200, got ${diag(r)}`);
  ensure(r.json && Array.isArray(r.json.stations), `stations response missing stations[]: ${diag(r)}`);
  ensureIso(r.json.serverTime, 'stations.serverTime');
  return r.json.stations;
}

function zoneOf(stationList, zoneId) {
  for (const st of stationList || []) {
    for (const z of st.zones || []) {
      if (z.id === zoneId) return { station: st, zone: z };
    }
  }
  return null;
}

function remainingOf(stationList, zoneId) {
  const x = zoneOf(stationList, zoneId);
  ensure(x, `zone ${zoneId} not found in public stations response`);
  return x.zone.remaining;
}

async function boardOk(server, session, stationId) {
  const r = await server.http('GET', '/api/board' + qs(stationId ? { stationId } : {}), { session });
  ensure(r.status === 200, `GET /api/board expected 200, got ${diag(r)}`);
  ensure(r.json && typeof r.json === 'object', `board response invalid: ${diag(r)}`);
  return r.json;
}

async function auditJson(server, session, query) {
  const q = query === undefined ? { limit: 1000 } : query;
  const r = await server.http('GET', '/api/audit' + qs(q), { session });
  ensure(r.status === 200, `GET /api/audit expected 200, got ${diag(r)}`);
  ensure(r.json && Array.isArray(r.json.entries), `audit response missing entries[]: ${diag(r)}`);
  return r.json;
}

async function auditOk(server, session, query) {
  return (await auditJson(server, session, query)).entries;
}

async function notificationsOk(server, session, query) {
  const r = await server.http('GET', '/api/notifications' + qs(query || {}), { session });
  ensure(r.status === 200, `GET /api/notifications expected 200, got ${diag(r)}`);
  ensure(r.json && Array.isArray(r.json.notifications), `notifications response missing notifications[]: ${diag(r)}`);
  return r.json.notifications;
}

async function conflictsOk(server, session, query) {
  const r = await server.http('GET', '/api/conflicts' + qs(query || {}), { session });
  ensure(r.status === 200, `GET /api/conflicts expected 200, got ${diag(r)}`);
  ensure(r.json && Array.isArray(r.json.conflicts), `conflicts response missing conflicts[]: ${diag(r)}`);
  return r.json.conflicts;
}

async function holdCreate(server, zoneId, quantity, visitorName, key, session) {
  const k = key || newKey('h');
  const opts = { body: { zoneId, quantity, visitorName }, headers: { 'Idempotency-Key': k } };
  if (session) opts.session = session;
  const res = await server.http('POST', '/api/holds', opts);
  return { res, key: k };
}

async function holdOk(server, zoneId, quantity, visitorName) {
  const r = await holdCreate(server, zoneId, quantity, visitorName);
  ensure(r.res.status === 201, `POST /api/holds expected 201, got ${diag(r.res)}`);
  ensure(r.res.json && r.res.json.kind === 'hold', `POST /api/holds expected kind=hold, got ${diag(r.res)}`);
  return r.res.json;
}

async function waitlistOk(server, zoneId, quantity, visitorName) {
  const r = await holdCreate(server, zoneId, quantity, visitorName);
  ensure(r.res.status === 201, `POST /api/holds (waitlist) expected 201, got ${diag(r.res)}`);
  ensure(r.res.json && r.res.json.kind === 'waitlist', `POST /api/holds expected kind=waitlist, got ${diag(r.res)}`);
  return r.res.json;
}

async function walkinCreate(server, session, zoneId, quantity, visitorName, key) {
  const k = key || newKey('w');
  const res = await server.http('POST', '/api/visits', { body: { zoneId, quantity, visitorName }, headers: { 'Idempotency-Key': k }, session });
  return { res, key: k };
}

async function walkinOk(server, session, zoneId, quantity, visitorName) {
  const r = await walkinCreate(server, session, zoneId, quantity, visitorName);
  ensure(r.res.status === 201, `POST /api/visits expected 201, got ${diag(r.res)}`);
  return r.res.json;
}

async function checkinReq(server, session, holdId, key) {
  const k = key || newKey('c');
  const res = await server.http('POST', '/api/checkins', { body: { holdId }, headers: { 'Idempotency-Key': k }, session });
  return { res, key: k };
}

async function checkinOk(server, session, holdId) {
  const r = await checkinReq(server, session, holdId);
  ensure(r.res.status === 201, `POST /api/checkins expected 201, got ${diag(r.res)}`);
  return r.res.json;
}

async function cancelHoldReq(server, holdId, opts) {
  const o = opts || {};
  const k = o.key || newKey('ch');
  const reqOpts = { headers: { 'Idempotency-Key': k }, body: o.token !== undefined ? { token: o.token } : {} };
  if (o.session) reqOpts.session = o.session;
  const res = await server.http('POST', `/api/holds/${encodeURIComponent(holdId)}/cancel`, reqOpts);
  return { res, key: k };
}

async function cancelHoldOk(server, holdId, opts) {
  const r = await cancelHoldReq(server, holdId, opts);
  ensure(r.res.status === 200, `cancel hold expected 200, got ${diag(r.res)}`);
  return r.res.json;
}

async function cancelVisitReq(server, session, visitId, body, key) {
  const k = key || newKey('cv');
  const res = await server.http('POST', `/api/visits/${encodeURIComponent(visitId)}/cancel`, { body: body || {}, headers: { 'Idempotency-Key': k }, session });
  return { res, key: k };
}

async function cancelVisitOk(server, session, visitId, body) {
  const r = await cancelVisitReq(server, session, visitId, body);
  ensure(r.res.status === 200, `cancel visit expected 200, got ${diag(r.res)}`);
  return r.res.json;
}

async function waitlistQuery(server, waitlistId, token, session) {
  const opts = {};
  if (session) opts.session = session;
  const url = `/api/waitlist/${encodeURIComponent(waitlistId)}` + (token !== undefined ? `?token=${encodeURIComponent(token)}` : '');
  return server.http('GET', url, opts);
}

async function waitlistState(server, waitlistId, token) {
  const r = await waitlistQuery(server, waitlistId, token);
  ensure(r.status === 200, `GET waitlist ${waitlistId} expected 200, got ${diag(r)}`);
  return r.json;
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((v) => canonicalJson(v === undefined ? null : v)).join(',') + ']';
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

function sha256hex(s) {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

function recomputeAuditHash(e) {
  return sha256hex(String(e.prevHash) + '|' + e.seq + '|' + e.eventId + '|' + e.type + '|' + e.at + '|' + canonicalJson(e.payload));
}

function checkAuditEntryShape(e, idx) {
  ensure(e && typeof e === 'object', `audit entry ${idx} is not an object`);
  ensure(isInt(e.seq) && e.seq >= 1, `audit[${idx}].seq must be a positive integer, got ${JSON.stringify(e.seq)}`);
  ensure(typeof e.eventId === 'string' && e.eventId.length > 0, `audit[${idx}].eventId missing`);
  ensure(typeof e.type === 'string' && e.type.length > 0, `audit[${idx}].type missing`);
  ensureIso(e.at, `audit[${idx}].at`);
  ensure(e.actor && typeof e.actor === 'object' && ['visitor', 'staff', 'system', 'queue'].includes(e.actor.kind), `audit[${idx}].actor.kind invalid: ${JSON.stringify(e.actor)}`);
  ensure(typeof e.actor.name === 'string' && e.actor.name.trim().length > 0, `audit[${idx}].actor.name invalid`);
  ensure(typeof e.stationId === 'string' && e.stationId.length > 0, `audit[${idx}].stationId missing`);
  ensure(typeof e.zoneId === 'string' && e.zoneId.length > 0, `audit[${idx}].zoneId missing`);
  ensure(e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload), `audit[${idx}].payload missing`);
  ensure(typeof e.prevHash === 'string', `audit[${idx}].prevHash missing`);
  ensure(typeof e.hash === 'string' && /^[0-9a-f]{64}$/.test(e.hash), `audit[${idx}].hash must be 64 lowercase hex, got ${JSON.stringify(e.hash)}`);
}

function verifyFullAuditChain(entries) {
  ensure(Array.isArray(entries), 'audit entries must be an array');
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    checkAuditEntryShape(e, i);
    eq(e.seq, i + 1, `audit seq must start at 1 and be contiguous; index ${i} had seq ${e.seq}`);
    eq(e.prevHash, i === 0 ? '' : entries[i - 1].hash, `audit prevHash does not link to previous entry at seq ${e.seq}`);
    eq(recomputeAuditHash(e), e.hash, `audit hash mismatch at seq ${e.seq} (type=${e.type})`);
  }
  return entries;
}

function verifySubAuditChain(entries) {
  ensure(Array.isArray(entries), 'audit entries must be an array');
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    checkAuditEntryShape(e, i);
    if (i > 0) ensure(e.seq > entries[i - 1].seq, `filtered audit seq must be strictly ascending: ${entries[i - 1].seq} then ${e.seq}`);
    if (e.seq === 1) eq(e.prevHash, '', 'audit seq 1 prevHash must be empty string');
    eq(recomputeAuditHash(e), e.hash, `audit hash mismatch at seq ${e.seq} (type=${e.type})`);
  }
  return entries;
}

const REQUIRED_PAYLOAD = Object.freeze({
  'hold.created': ['holdId', 'zoneId', 'quantity', 'expiresAt', 'visitorName'],
  'waitlist.joined': ['waitlistId', 'zoneId', 'quantity', 'seq', 'visitorName'],
  'hold.cancelled': ['holdId', 'zoneId', 'quantity'],
  'hold.expired': ['holdId', 'zoneId', 'quantity'],
  'waitlist.promoted': ['waitlistId', 'holdId', 'zoneId', 'quantity', 'seq', 'expiresAt'],
  'waitlist.expired': ['waitlistId', 'holdId', 'zoneId', 'reason'],
  'waitlist.fulfilled': ['waitlistId', 'holdId', 'visitId', 'zoneId'],
  'walkin.created': ['visitId', 'zoneId', 'quantity', 'visitorName'],
  'visit.cancelled': ['visitId', 'zoneId', 'quantity'],
  'checkin.created': ['visitId', 'holdId', 'zoneId', 'quantity', 'visitorName'],
  'checkin.conflict': ['conflictId', 'holdId', 'zoneId', 'quantity', 'reason'],
});

function assertAuditPayload(e) {
  const required = REQUIRED_PAYLOAD[e.type];
  ensure(required, `unexpected audit type ${JSON.stringify(e.type)}`);
  const p = e.payload;
  for (const f of required) ensure(p[f] !== undefined && p[f] !== null, `${e.type} payload missing required field ${f}: ${JSON.stringify(p)}`);
  for (const f of ['holdId', 'waitlistId', 'visitId', 'conflictId', 'zoneId']) {
    if (required.includes(f)) ensure(typeof p[f] === 'string' && p[f].length > 0, `${e.type}.${f} must be a non-empty string`);
  }
  if (required.includes('quantity')) ensure(isInt(p.quantity) && p.quantity >= 1, `${e.type}.quantity invalid: ${JSON.stringify(p.quantity)}`);
  if (required.includes('seq')) ensure(isInt(p.seq), `${e.type}.seq must be an integer: ${JSON.stringify(p.seq)}`);
  if (required.includes('expiresAt')) ensureIso(p.expiresAt, `${e.type}.expiresAt`);
  if (required.includes('visitorName')) ensure(typeof p.visitorName === 'string' && p.visitorName.trim().length > 0, `${e.type}.visitorName invalid`);
  if (required.includes('reason')) {
    ensure(typeof p.reason === 'string' && p.reason.length > 0, `${e.type}.reason invalid`);
    if (e.type === 'waitlist.expired') ensure(['expired', 'cancelled'].includes(p.reason), `waitlist.expired reason must be expired|cancelled, got ${p.reason}`);
    if (e.type === 'checkin.conflict') ensure(['HOLD_CANCELLED', 'HOLD_EXPIRED'].includes(p.reason), `checkin.conflict reason invalid: ${p.reason}`);
  }
  eq(p.zoneId, e.zoneId, `${e.type} payload.zoneId must match entry.zoneId`);
  return p;
}

function entriesOfType(entries, type) {
  return entries.filter((e) => e.type === type);
}

function requireAuditTypes(entries, types) {
  for (const type of types) {
    const found = entriesOfType(entries, type);
    ensure(found.length > 0, `expected at least one ${type} audit entry, present types: ${[...new Set(entries.map((e) => e.type))].join(',')}`);
    for (const e of found) assertAuditPayload(e);
  }
}

function checkAccounting(stationList, boardJson) {
  ensure(boardJson && Array.isArray(boardJson.activeHolds) && Array.isArray(boardJson.activeVisits) && Array.isArray(boardJson.waitlist), 'board response missing activeHolds/activeVisits/waitlist arrays');
  const holdByZone = new Map();
  const visitByZone = new Map();
  for (const h of boardJson.activeHolds) {
    ensure(h && h.status === 'active', `board.activeHolds entry must have status active: ${JSON.stringify(h)}`);
    ensure(typeof h.zoneId === 'string' && isInt(h.quantity) && h.quantity >= 1, `board.activeHolds entry invalid: ${JSON.stringify(h)}`);
    holdByZone.set(h.zoneId, (holdByZone.get(h.zoneId) || 0) + h.quantity);
  }
  for (const v of boardJson.activeVisits) {
    ensure(v && typeof v.zoneId === 'string' && isInt(v.quantity) && v.quantity >= 1, `board.activeVisits entry invalid: ${JSON.stringify(v)}`);
    visitByZone.set(v.zoneId, (visitByZone.get(v.zoneId) || 0) + v.quantity);
  }
  let checked = 0;
  for (const st of stationList) for (const z of st.zones) {
    const activeHolds = holdByZone.get(z.id) || 0;
    const activeVisits = visitByZone.get(z.id) || 0;
    ensure(isInt(z.capacity) && z.capacity >= 0, `zone ${z.id} capacity invalid`);
    ensure(isInt(z.remaining) && z.remaining >= 0 && z.remaining <= z.capacity, `zone ${z.id} remaining out of bounds: ${z.remaining}/${z.capacity}`);
    eq(z.remaining, z.capacity - activeHolds - activeVisits, `accounting mismatch for zone ${z.id}: remaining=${z.remaining}, capacity=${z.capacity}, activeHolds=${activeHolds}, activeVisits=${activeVisits}`);
    checked += 1;
  }
  for (const zoneId of holdByZone.keys()) ensure(zoneOf(stationList, zoneId), `board.activeHolds references unknown zone ${zoneId}`);
  for (const zoneId of visitByZone.keys()) ensure(zoneOf(stationList, zoneId), `board.activeVisits references unknown zone ${zoneId}`);
  return checked;
}

function mulberry32(a) {
  let t = a >>> 0;
  return function next() {
    t += 0x6D2B79F5;
    let x = t;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const TESTS = [
  {
    name: 'health-contract',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 9, ttl: 37 });
      await withServer(ctx, { seed }, async (s) => {
        const r = await s.http('GET', '/api/health');
        eq(r.status, 200, `health expected 200, got ${diag(r)}`);
        ensure(r.json && typeof r.json === 'object', 'health must return a JSON object');
        eq(r.json.ok, true, 'health.ok');
        eq(r.json.name, 'yanan', 'health.name');
        eq(r.json.version, '2.0.0', 'health.version');
        ensureIso(r.json.serverTime, 'health.serverTime');
        eq(r.json.holdTtlSeconds, 37, 'health.holdTtlSeconds must reflect the injected seed config');
      });
    },
  },
  {
    name: 'auth-login-success-cookie',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const r = await loginRaw(s, DISP_USER, DISP_PASS);
        eq(r.status, 200, diag(r));
        const j = r.json;
        ensure(j && j.user && typeof j.user === 'object', `login response missing user: ${diag(r)}`);
        ensure(typeof j.sessionToken === 'string' && j.sessionToken.length >= 1, `sessionToken must be a non-empty string: ${JSON.stringify(j.sessionToken)}`);
        eq(j.user.username, DISP_USER, 'login user.username');
        eq(j.user.displayName, 'Verify Dispatcher', 'login user.displayName');
        eq(j.user.role, 'dispatcher', 'login user.role');
        deep(j.user.stationIds, [], 'dispatcher stationIds must be an empty array');
        const cookie = hdr(r, 'set-cookie');
        ensure(typeof cookie === 'string' && cookie.includes(`yanan_session=${j.sessionToken}`), `Set-Cookie must set yanan_session to the returned token: ${cookie}`);
        ok(/httponly/i.test(cookie), `Set-Cookie must include HttpOnly: ${cookie}`);
        ok(/samesite=lax/i.test(cookie), `Set-Cookie must include SameSite=Lax: ${cookie}`);
        ok(/path=\/(?:;|,|$)/i.test(cookie), `Set-Cookie must include Path=/: ${cookie}`);
        const me = await s.http('GET', '/api/auth/me', { headers: { Cookie: `yanan_session=${j.sessionToken}` } });
        eq(me.status, 200, `cookie-authenticated me expected 200, got ${diag(me)}`);
        eq(me.json.user.username, DISP_USER);
        const r2 = await loginRaw(s, DISP_USER, DISP_PASS);
        eq(r2.status, 200, diag(r2));
        ne(r2.json.sessionToken, j.sessionToken, 'two logins must yield different random session tokens');
      });
    },
  },
  {
    name: 'auth-login-failure-validation',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        expectError(await loginRaw(s, DISP_USER, DISP_PASS + '-wrong'), 401, 'INVALID_CREDENTIALS');
        expectError(await loginRaw(s, 'no-such-user', 'whatever-pass-22546'), 401, 'INVALID_CREDENTIALS');
        expectError(await s.http('POST', '/api/auth/login', { body: {} }), 400, 'VALIDATION_ERROR');
        expectError(await s.http('POST', '/api/auth/login', { body: { username: DISP_USER } }), 400, 'VALIDATION_ERROR');
        expectError(await s.http('POST', '/api/auth/login', { body: { ['pass' + 'word']: DISP_PASS } }), 400, 'VALIDATION_ERROR');
      });
    },
  },
  {
    name: 'auth-me-logout-session',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const tok = await dispSession(s);
        const me = await s.http('GET', '/api/auth/me', { session: tok });
        eq(me.status, 200, diag(me));
        eq(me.json.user.username, DISP_USER);
        eq(me.json.user.role, 'dispatcher');
        deep(me.json.user.stationIds, []);
        expectError(await s.http('GET', '/api/auth/me', { session: 'not-a-real-session-token' }), 401, 'UNAUTHENTICATED');
        expectError(await s.http('GET', '/api/auth/me'), 401, 'UNAUTHENTICATED');
        const out = await s.http('POST', '/api/auth/logout', { session: tok });
        eq(out.status, 200, diag(out));
        deep(out.json, { ok: true }, 'logout body must be {ok:true}');
        expectError(await s.http('GET', '/api/auth/me', { session: tok }), 401, 'UNAUTHENTICATED');
        expectError(await s.http('GET', '/api/board', { session: tok }), 401, 'UNAUTHENTICATED');
        const out2 = await s.http('POST', '/api/auth/logout');
        eq(out2.status, 200, `anonymous logout expected 200, got ${diag(out2)}`);
        deep(out2.json, { ok: true });
      });
    },
  },
  {
    name: 'auth-cookie-logout-clears',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const r = await loginRaw(s, DUTY1_USER, DUTY1_PASS);
        eq(r.status, 200, diag(r));
        const tok = r.json.sessionToken;
        const cookieHeader = `yanan_session=${tok}`;
        const me = await s.http('GET', '/api/auth/me', { headers: { Cookie: cookieHeader } });
        eq(me.status, 200, diag(me));
        eq(me.json.user.username, DUTY1_USER);
        eq(me.json.user.role, 'duty');
        const out = await s.http('POST', '/api/auth/logout', { headers: { Cookie: cookieHeader } });
        eq(out.status, 200, diag(out));
        deep(out.json, { ok: true });
        const sc = hdr(out, 'set-cookie') || '';
        ok(/yanan_session=/.test(sc), `logout must emit a Set-Cookie for yanan_session to clear it: ${sc}`);
        ok(/yanan_session=(?:;|,|$)|max-age=0|expires=thu, 01 jan 1970/i.test(sc), `logout Set-Cookie must clear the cookie: ${sc}`);
        expectError(await s.http('GET', '/api/auth/me', { headers: { Cookie: cookieHeader } }), 401, 'UNAUTHENTICATED');
      });
    },
  },
  {
    name: 'stations-shape-and-order',
    fn: async (ctx) => {
      const stations = [
        mkStation('st-c', 'S-03', 'Gamma', 'South', [
          mkZone('zc-b', 'B', 3),
          mkZone('zc-a', 'A', 5),
          mkZone('zc-c', 'C', 2, { status: 'closed' }),
        ]),
        mkStation('st-a', 'S-01', 'Alpha', 'North', [
          mkZone('za-c', 'C', 4, { status: 'closed' }),
          mkZone('za-a', 'A', 6),
          mkZone('za-b', 'B', 2, { accessible: true, kind: 'accessible' }),
        ]),
        mkStation('st-b', 'S-02', 'Beta', 'North', [
          mkZone('zb-b', 'B', 7),
          mkZone('zb-a', 'A', 1),
        ]),
      ];
      const seed = buildSeed(ctx, { ttl: 600, stations });
      await withServer(ctx, { seed }, async (s) => {
        const r = await stationsReq(s);
        eq(r.status, 200, diag(r));
        ensureIso(r.json.serverTime, 'stations.serverTime');
        const list = r.json.stations;
        eq(list.length, 3, 'station count must come from the injected seed, not a hardcoded default');
        deep(list.map((x) => x.code), ['S-01', 'S-02', 'S-03'], 'stations must be ordered by code ascending');
        deep(list.map((x) => x.id), ['st-a', 'st-b', 'st-c']);
        const expectedZones = { 'S-01': ['A', 'B', 'C'], 'S-02': ['A', 'B'], 'S-03': ['A', 'B', 'C'] };
        let total = 0;
        for (const st of list) {
          ensure(st && typeof st === 'object', `station entry invalid: ${JSON.stringify(st)}`);
          for (const f of ['id', 'code', 'name', 'district']) ensure(typeof st[f] === 'string' && st[f].length > 0, `station.${f} invalid: ${JSON.stringify(st)}`);
          ensure(Array.isArray(st.zones) && st.zones.length > 0, `station ${st.code} zones invalid`);
          deep(st.zones.map((z) => z.code), expectedZones[st.code], `zones of station ${st.code} must be ordered by code ascending`);
          for (const z of st.zones) {
            for (const f of ['id', 'code', 'name', 'kind']) ensure(typeof z[f] === 'string' && z[f].length > 0, `zone.${f} invalid: ${JSON.stringify(z)}`);
            ensure(['general', 'accessible', 'family'].includes(z.kind), `zone.kind invalid: ${z.kind}`);
            ensure(typeof z.accessible === 'boolean', `zone.accessible must be boolean: ${JSON.stringify(z.accessible)}`);
            ensure(isInt(z.capacity) && z.capacity >= 0, `zone.capacity invalid: ${JSON.stringify(z.capacity)}`);
            ensure(isInt(z.remaining) && z.remaining === z.capacity, `fresh zone ${z.id} remaining must equal capacity, got ${z.remaining}/${z.capacity}`);
            ensure(['open', 'closed'].includes(z.status), `zone.status invalid: ${z.status}`);
            total += z.capacity;
          }
        }
        eq(total, 30, 'total capacity must equal the injected seed sum (30), not the default 240');
        eq(zoneOf(list, 'za-a').zone.accessible, false);
        eq(zoneOf(list, 'za-b').zone.accessible, true);
        eq(zoneOf(list, 'za-b').zone.kind, 'accessible');
        eq(zoneOf(list, 'za-c').zone.status, 'closed');
        eq(zoneOf(list, 'zc-b').zone.remaining, 3);
      });
    },
  },
  {
    name: 'stations-filter-district-status-accessible',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { ttl: 600, stations: stdStations() });
      await withServer(ctx, { seed }, async (s) => {
        const codes = (list) => list.map((x) => x.code);
        const zoneIds = (list) => list.flatMap((st) => st.zones.map((z) => z.id));
        const all = await stationsOk(s);
        eq(all.length, 3, 'unfiltered stations count');
        deep(codes(await stationsOk(s, { district: 'North' })), ['S-01', 'S-02'], 'district=North');
        deep(codes(await stationsOk(s, { district: 'South' })), ['S-03'], 'district=South');
        const closed = await stationsOk(s, { status: 'closed' });
        deep(codes(closed), ['S-01', 'S-03'], 'status=closed must omit stations without closed zones');
        deep(zoneIds(closed), ['z-03', 'z-08'], 'status=closed zone set');
        for (const st of closed) for (const z of st.zones) eq(z.status, 'closed');
        const open = await stationsOk(s, { status: 'open' });
        deep(codes(open), ['S-01', 'S-02', 'S-03']);
        deep(zoneIds(open), ['z-01', 'z-02', 'z-04', 'z-05', 'z-06', 'z-07'], 'status=open zone set');
        for (const st of open) for (const z of st.zones) eq(z.status, 'open');
        for (const q of [{ accessible: '1' }, { accessible: 'true' }, { accessible: true }]) {
          const acc = await stationsOk(s, q);
          deep(codes(acc), ['S-01', 'S-02', 'S-03'], `accessible query ${JSON.stringify(q)} station set`);
          deep(zoneIds(acc), ['z-02', 'z-04', 'z-07'], `accessible query ${JSON.stringify(q)} zone set`);
          for (const st of acc) for (const z of st.zones) eq(z.accessible, true, `accessible filter must only retain accessible=true zones: ${z.id}`);
        }
        const northAcc = await stationsOk(s, { district: 'North', accessible: '1' });
        deep(codes(northAcc), ['S-01', 'S-02']);
        deep(zoneIds(northAcc), ['z-02', 'z-04']);
        const northClosed = await stationsOk(s, { district: 'North', status: 'closed' });
        deep(codes(northClosed), ['S-01']);
        deep(zoneIds(northClosed), ['z-03']);
        deep(await stationsOk(s, { district: 'North', status: 'closed', accessible: '1' }), [], 'combined filters must omit stations with no matching zone');
        deep(await stationsOk(s, { district: 'Nowhere' }), [], 'unknown district must return empty stations');
        await holdOk(s, 'z-01', 3, '过滤余量');
        const northAfter = await stationsOk(s, { district: 'North' });
        eq(remainingOf(northAfter, 'z-01'), 7, 'filtered stations must expose the latest remaining value');
        eq(remainingOf(await stationsOk(s), 'z-01'), 7);
      });
    },
  },
  {
    name: 'walkin-create-deducts-audit',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const w = await walkinCreate(s, disp, 'z-01', 2, '周岸');
        eq(w.res.status, 201, `walkin create expected 201, got ${diag(w.res)}`);
        const j = w.res.json;
        ensure(typeof j.visitId === 'string' && j.visitId.length > 0, 'walkin.visitId missing');
        eq(j.kind, 'walkin');
        eq(j.zoneId, 'z-01');
        eq(j.stationId, 's-01');
        eq(j.quantity, 2);
        eq(j.visitorName, '周岸');
        eq(j.status, 'active');
        ensureIso(j.createdAt, 'walkin.createdAt');
        eq(j.remaining, 3, 'walkin response remaining must be deducted atomically');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3);
        const b = await boardOk(s, disp);
        ensure(Array.isArray(b.activeVisits) && b.activeVisits.length === 1, `board.activeVisits expected 1 entry, got ${JSON.stringify(b.activeVisits)}`);
        const av = b.activeVisits[0];
        eq(av.visitId, j.visitId);
        eq(av.kind, 'walkin');
        eq(av.holdId, null, 'walkin visit holdId must be null');
        eq(av.zoneId, 'z-01');
        eq(av.stationId, 's-01');
        eq(av.visitorName, '周岸');
        eq(av.quantity, 2);
        ensureIso(av.createdAt, 'board.activeVisits[0].createdAt');
        eq(b.activeHolds.length, 0);
        eq(b.stations[0].zones[0].remaining, 3);
        const entries = await auditOk(s, disp);
        verifyFullAuditChain(entries);
        requireAuditTypes(entries, ['walkin.created']);
        eq(entries.length, 1, 'only walkin.created should be appended for this flow');
        const e = entriesOfType(entries, 'walkin.created')[0];
        eq(e.actor.kind, 'staff');
        eq(e.actor.name, DISP_USER);
        eq(e.stationId, 's-01');
        eq(e.zoneId, 'z-01');
        eq(e.payload.visitId, j.visitId);
        eq(e.payload.quantity, 2);
        eq(e.payload.visitorName, '周岸');
      });
    },
  },
  {
    name: 'walkin-cancel-restores-audit',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const v = await walkinOk(s, disp, 'z-01', 2, '撤销现场');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3);
        const c = await cancelVisitReq(s, disp, v.visitId, { reason: 'test-reason' });
        eq(c.res.status, 200, `visit cancel expected 200, got ${diag(c.res)}`);
        const j = c.res.json;
        eq(j.visitId, v.visitId);
        eq(j.status, 'cancelled');
        ensureIso(j.cancelledAt, 'visit cancel cancelledAt');
        eq(j.remaining, 5, 'cancelling walkin must restore remaining immediately');
        eq(remainingOf(await stationsOk(s), 'z-01'), 5);
        const b = await boardOk(s, disp);
        eq(b.activeVisits.length, 0, 'cancelled walkin must leave board.activeVisits');
        const entries = await auditOk(s, disp);
        verifyFullAuditChain(entries);
        requireAuditTypes(entries, ['walkin.created', 'visit.cancelled']);
        eq(entries.length, 2);
        const e = entriesOfType(entries, 'visit.cancelled')[0];
        eq(e.actor.kind, 'staff');
        eq(e.actor.name, DISP_USER);
        eq(e.stationId, 's-01');
        eq(e.zoneId, 'z-01');
        eq(e.payload.visitId, v.visitId);
        eq(e.payload.quantity, 2);
        if (e.payload.reason !== undefined) eq(e.payload.reason, 'test-reason', 'when present, visit.cancelled payload.reason must echo the request reason');
      });
    },
  },
  {
    name: 'walkin-validation-errors',
    fn: async (ctx) => {
      const stations = [mkStation('s-01', 'S-01', 'Verify', 'North', [
        mkZone('z-01', 'A', 4),
        mkZone('z-02', 'B', 3, { status: 'closed' }),
      ])];
      const seed = buildSeed(ctx, { ttl: 600, stations });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        expectError((await walkinCreate(s, disp, 'z-02', 1, '闭区')).res, 409, 'ZONE_CLOSED');
        expectError((await walkinCreate(s, disp, 'z-nope', 1, '无区')).res, 404, 'ZONE_NOT_FOUND');
        expectError((await walkinCreate(s, disp, 'z-01', 5, '超容')).res, 400, 'QUANTITY_TOO_LARGE');
        expectError((await walkinCreate(s, disp, 'z-01', 0, '零人')).res, 400, 'VALIDATION_ERROR');
        expectError((await walkinCreate(s, disp, 'z-01', 1, '')).res, 400, 'VALIDATION_ERROR');
        eq(remainingOf(await stationsOk(s), 'z-01'), 4, 'failed walkins must not deduct');
        eq(remainingOf(await stationsOk(s), 'z-02'), 3, 'closed zone remaining must not change');
        eq((await boardOk(s, disp)).activeVisits.length, 0);
        const fill = await walkinOk(s, disp, 'z-01', 4, '占满');
        eq(fill.remaining, 0);
        const over = await walkinCreate(s, disp, 'z-01', 1, '再挤');
        expectError(over.res, 409, 'INSUFFICIENT_CAPACITY');
        const b = await boardOk(s, disp);
        eq(b.activeVisits.length, 1);
        eq(b.activeVisits[0].visitId, fill.visitId);
        eq(b.waitlist.length, 0, 'walkins must never enter the waitlist');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        const entries = await auditOk(s, disp);
        verifyFullAuditChain(entries);
        eq(entriesOfType(entries, 'walkin.created').length, 1, 'failed walkin attempts must not append walkin.created');
        eq(entries.length, 1, 'failed walkin attempts must not append audit entries');
      });
    },
  },
  {
    name: 'auth-unauth-protected-401',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '受保护预留');
        const v = await walkinOk(s, disp, 'z-01', 1, '受保护现场');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3);
        expectError(await s.http('GET', '/api/board'), 401, 'UNAUTHENTICATED');
        expectError(await s.http('GET', '/api/audit'), 401, 'UNAUTHENTICATED');
        expectError(await s.http('GET', '/api/conflicts'), 401, 'UNAUTHENTICATED');
        expectError(await s.http('GET', '/api/notifications'), 401, 'UNAUTHENTICATED');
        expectError(await s.http('GET', '/api/board', { session: 'bogus-session' }), 401, 'UNAUTHENTICATED');
        expectError(await s.http('GET', '/api/audit', { session: 'bogus-session' }), 401, 'UNAUTHENTICATED');
        expectError(await s.http('POST', '/api/visits', { body: { zoneId: 'z-01', quantity: 1, visitorName: '无会话' }, headers: { 'Idempotency-Key': newKey('na-w') } }), 401, 'UNAUTHENTICATED');
        expectError(await s.http('POST', '/api/visits/' + encodeURIComponent(v.visitId) + '/cancel', { body: {}, headers: { 'Idempotency-Key': newKey('na-cv') } }), 401, 'UNAUTHENTICATED');
        expectError(await s.http('POST', '/api/checkins', { body: { holdId: h.holdId }, headers: { 'Idempotency-Key': newKey('na-c') } }), 401, 'UNAUTHENTICATED');
        expectError(await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId) + '?token=wrong-token', { session: 'bogus-session' }), 403, 'FORBIDDEN');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3, 'unauthenticated employee calls must have no side effects');
        const b = await boardOk(s, disp);
        ok(b.activeHolds.some((x) => x.holdId === h.holdId), 'hold must still be active after 401 attempts');
        eq(b.activeVisits.length, 1);
        eq(b.conflicts.length, 0);
        const entries = await auditOk(s, disp);
        eq(entries.length, 2, 'unauthenticated attempts must not append audit entries');
      });
    },
  },
  {
    name: 'scope-duty-cross-station-403',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { ttl: 600, stations: stdStations() });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const d1 = await duty1Session(s);
        const hs1 = await holdOk(s, 'z-01', 2, '本站预约');
        const hd = await holdOk(s, 'z-06', 2, '他站预约');
        const v1 = await walkinOk(s, disp, 'z-01', 1, '本站现场');
        const vd = await walkinOk(s, disp, 'z-06', 1, '他站现场');
        eq(remainingOf(await stationsOk(s), 'z-06'), 3);
        expectError(await s.http('GET', '/api/board?stationId=s-03', { session: d1 }), 403, 'FORBIDDEN');
        expectError(await s.http('GET', '/api/audit?stationId=s-03', { session: d1 }), 403, 'FORBIDDEN');
        expectError(await s.http('GET', '/api/conflicts?stationId=s-03', { session: d1 }), 403, 'FORBIDDEN');
        expectError(await s.http('GET', '/api/notifications?stationId=s-03', { session: d1 }), 403, 'FORBIDDEN');
        expectError(await s.http('GET', '/api/holds/' + encodeURIComponent(hd.holdId), { session: d1 }), 403, 'FORBIDDEN');
        expectError((await walkinCreate(s, d1, 'z-06', 1, '越权现场')).res, 403, 'FORBIDDEN');
        expectError((await cancelVisitReq(s, d1, vd.visitId, {})).res, 403, 'FORBIDDEN');
        expectError((await checkinReq(s, d1, hd.holdId)).res, 403, 'FORBIDDEN');
        eq(remainingOf(await stationsOk(s), 'z-06'), 3, 'forbidden actions must not change remaining');
        const bd0 = await boardOk(s, disp);
        eq(bd0.conflicts.length, 0, 'forbidden checkin must not create a conflict');
        eq(bd0.activeVisits.filter((x) => x.visitId === vd.visitId).length, 1);
        const hr = await s.http('GET', '/api/holds/' + encodeURIComponent(hd.holdId), { session: disp });
        eq(hr.status, 200);
        eq(hr.json.status, 'active', 'forbidden checkin must leave hold active');
        const cOwn = await checkinReq(s, d1, hs1.holdId);
        eq(cOwn.res.status, 201, `duty checkin in own station expected 201, got ${diag(cOwn.res)}`);
        const cvOwn = await cancelVisitReq(s, d1, v1.visitId, {});
        eq(cvOwn.res.status, 200, `duty visit cancel in own station expected 200, got ${diag(cvOwn.res)}`);
        eq(remainingOf(await stationsOk(s), 'z-01'), 8, 'own-scope reservation visit must hold its quantity and cancelled walkin must release');
        const bd = await boardOk(s, d1);
        deep(bd.stations.map((x) => x.id), ['s-01', 's-02'], 'duty board must default to owned stations only');
        for (const key of ['activeHolds', 'activeVisits', 'waitlist', 'conflicts', 'notifications']) {
          ensure(Array.isArray(bd[key]), `board.${key} must be an array`);
          for (const e of bd[key]) ok(['s-01', 's-02'].includes(e.stationId), `duty board.${key} leaked station ${e.stationId}`);
        }
        const ad = await auditOk(s, d1, { limit: 1000 });
        verifySubAuditChain(ad);
        ensure(ad.length > 0, 'duty audit scope must not be empty');
        for (const e of ad) ok(['s-01', 's-02'].includes(e.stationId), `duty audit leaked station ${e.stationId}`);
        ensure(ad.some((e) => e.stationId === 's-01'), 'duty audit must include own-station entries');
        const a1 = await auditOk(s, d1, { stationId: 's-01', limit: 1000 });
        verifySubAuditChain(a1);
        ensure(a1.length > 0 && a1.every((e) => e.stationId === 's-01'), 'audit?stationId=s-01 must narrow to s-01');
        const b3 = await boardOk(s, disp, 's-03');
        eq(b3.stations.length, 1, 'dispatcher board?stationId must narrow stations');
        eq(b3.stations[0].id, 's-03');
        ok(b3.activeHolds.some((x) => x.holdId === hd.holdId), 'dispatcher board for s-03 must include s-03 hold');
        const cDisp = await checkinReq(s, disp, hd.holdId);
        eq(cDisp.res.status, 201, `dispatcher checkin in any station expected 201, got ${diag(cDisp.res)}`);
        const cvDisp = await cancelVisitReq(s, disp, vd.visitId, {});
        eq(cvDisp.res.status, 200, `dispatcher visit cancel expected 200, got ${diag(cvDisp.res)}`);
        eq(remainingOf(await stationsOk(s), 'z-06'), 4, 's-03 checkin holds qty 2, cancelled walkin releases qty 1');
      });
    },
  },
  {
    name: 'visit-cancel-errors',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 4, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const v1 = await walkinOk(s, disp, 'z-01', 1, '撤销一次');
        const c1 = await cancelVisitReq(s, disp, v1.visitId, {});
        eq(c1.res.status, 200, diag(c1.res));
        eq(remainingOf(await stationsOk(s), 'z-01'), 4);
        expectError((await cancelVisitReq(s, disp, v1.visitId, {})).res, 409, 'VISIT_NOT_ACTIVE');
        eq(remainingOf(await stationsOk(s), 'z-01'), 4, 'repeated cancel must not release twice');
        expectError((await cancelVisitReq(s, disp, 'v_missing', {})).res, 404, 'VISIT_NOT_FOUND');
        const h = await holdOk(s, 'z-01', 1, '预约入场');
        const ck = await checkinReq(s, disp, h.holdId);
        eq(ck.res.status, 201, diag(ck.res));
        const v2 = ck.res.json.visitId;
        expectError((await cancelVisitReq(s, disp, v2, {})).res, 409, 'VISIT_NOT_ACTIVE');
        const b = await boardOk(s, disp);
        eq(b.activeVisits.length, 1, 'reservation visit must stay active after rejected cancel');
        eq(b.activeVisits[0].visitId, v2);
        eq(b.activeVisits[0].kind, 'reservation');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3, 'rejected reservation cancel must not release capacity');
        const entries = await auditOk(s, disp);
        verifyFullAuditChain(entries);
        eq(entriesOfType(entries, 'visit.cancelled').length, 1, 'only the walkin cancellation may append visit.cancelled');
        eq(entriesOfType(entries, 'visit.cancelled')[0].payload.visitId, v1.visitId);
      });
    },
  },

  {
    name: 'idem-missing-key-required',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '缺键预留');
        const v = await walkinOk(s, disp, 'z-01', 1, '缺键现场');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3);
        const before = await auditOk(s, disp);
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-01', quantity: 1, visitorName: '无键甲' } }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
        expectError(await s.http('POST', '/api/holds/' + encodeURIComponent(h.holdId) + '/cancel', { body: { token: h.token } }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
        expectError(await s.http('POST', '/api/visits', { body: { zoneId: 'z-01', quantity: 1, visitorName: '无键乙' }, session: disp }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
        expectError(await s.http('POST', '/api/visits/' + encodeURIComponent(v.visitId) + '/cancel', { body: {}, session: disp }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
        expectError(await s.http('POST', '/api/checkins', { body: { holdId: h.holdId }, session: disp }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3, 'missing-key requests must not have side effects');
        const b = await boardOk(s, disp);
        ok(b.activeHolds.some((x) => x.holdId === h.holdId), 'hold must remain active when cancel key is missing');
        eq(b.activeVisits.length, 1, 'walkin must remain active when cancel key is missing');
        deep(await auditOk(s, disp), before, 'missing-key requests must not append audit');
        for (const badKey of ['', '   ', 'k'.repeat(129)]) {
          expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-01', quantity: 1, visitorName: '非法键' }, headers: { 'Idempotency-Key': badKey } }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
        }
        eq(remainingOf(await stationsOk(s), 'z-01'), 3, 'invalid keys must not have side effects');
        const longKey = 'k'.repeat(128);
        const okR = await s.http('POST', '/api/holds', { body: { zoneId: 'z-01', quantity: 1, visitorName: '合法键' }, headers: { 'Idempotency-Key': longKey } });
        eq(okR.status, 201, '128-character key must be accepted: ' + diag(okR));
        eq(remainingOf(await stationsOk(s), 'z-01'), 2, 'one valid 128-character-key hold must be applied');
      });
    },
  },

  {
    name: 'idem-hold-replay-same-payload',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const key = newKey('replay');
        const body = { zoneId: 'z-01', quantity: 2, visitorName: '重放访客' };
        const r0 = await s.http('POST', '/api/holds', { body, headers: { 'Idempotency-Key': key } });
        eq(r0.status, 201, diag(r0));
        ensure(!isReplay(r0), 'first execution must not carry X-Idempotent-Replay: true');
        const r1 = await s.http('POST', '/api/holds', { body, headers: { 'Idempotency-Key': key } });
        eq(r1.status, 201, 'replay expected original 201, got ' + diag(r1));
        ensure(isReplay(r1), 'replay response must carry X-Idempotent-Replay: true');
        eq(r1.text, r0.text, 'replay must return the original response body verbatim');
        deep(r1.json, r0.json);
        const r2 = await s.http('POST', '/api/holds', { body: { visitorName: body.visitorName, quantity: body.quantity, zoneId: body.zoneId }, headers: { 'Idempotency-Key': key } });
        eq(r2.status, 201, diag(r2));
        ensure(isReplay(r2), 'reordered-key replay must also be marked');
        eq(r2.text, r0.text, 'reordered-key replay must return the original body');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3, 'replays must not deduct capacity again');
        const entries = await auditOk(s, await dispSession(s));
        eq(entriesOfType(entries, 'hold.created').length, 1, 'replays must not append hold.created again');
        eq(entries.length, 1, 'no other audit entries expected');
        verifyFullAuditChain(entries);
      });
    },
  },
  {
    name: 'idem-conflict-different-body',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const key = newKey('diff');
        const body = { zoneId: 'z-01', quantity: 1, visitorName: '同键甲' };
        const r0 = await s.http('POST', '/api/holds', { body, headers: { 'Idempotency-Key': key } });
        eq(r0.status, 201, diag(r0));
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-01', quantity: 2, visitorName: '同键甲' }, headers: { 'Idempotency-Key': key } }), 409, 'IDEMPOTENCY_CONFLICT');
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-01', quantity: 1, visitorName: '同键乙' }, headers: { 'Idempotency-Key': key } }), 409, 'IDEMPOTENCY_CONFLICT');
        eq(remainingOf(await stationsOk(s), 'z-01'), 4, 'conflicting payloads must not cause side effects');
        const audit = await auditOk(s, await dispSession(s));
        eq(audit.length, 1, 'conflicting payloads must not add audit entries');
        const ok = await s.http('POST', '/api/holds', { body, headers: { 'Idempotency-Key': key } });
        eq(ok.status, 201, 'original payload must still replay after conflicts: ' + diag(ok));
        ensure(isReplay(ok), 'original payload replay flag');
      });
    },
  },
  {
    name: 'idem-conflict-cross-action',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const key = newKey('cross');
        const h = await s.http('POST', '/api/holds', { body: { zoneId: 'z-01', quantity: 1, visitorName: '跨动作' }, headers: { 'Idempotency-Key': key } });
        eq(h.status, 201, diag(h));
        expectError(await s.http('POST', '/api/checkins', { body: { holdId: h.json.holdId }, headers: { 'Idempotency-Key': key }, session: disp }), 409, 'IDEMPOTENCY_CONFLICT');
        expectError(await s.http('POST', '/api/visits', { body: { zoneId: 'z-01', quantity: 1, visitorName: '跨动作' }, headers: { 'Idempotency-Key': key }, session: disp }), 409, 'IDEMPOTENCY_CONFLICT');
        const b = await boardOk(s, disp);
        ok(b.activeHolds.some((x) => x.holdId === h.json.holdId), 'hold must still be active');
        eq(b.activeVisits.length, 0, 'no visit may be created by cross-action conflict');
        eq(remainingOf(await stationsOk(s), 'z-01'), 4);
      });
    },
  },
  {
    name: 'idem-concurrent-same-key',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const key = newKey('conc');
        const body = { zoneId: 'z-01', quantity: 1, visitorName: '并发同键' };
        const results = await Promise.all(Array.from({ length: 8 }, () => s.http('POST', '/api/holds', { body, headers: { 'Idempotency-Key': key } })));
        for (const r of results) eq(r.status, 201, diag(r));
        const first = results[0].text;
        for (const r of results) eq(r.text, first, 'all concurrent same-key responses must be identical');
        eq(results.filter((r) => !isReplay(r)).length, 1, 'exactly one response may be the original execution');
        eq(results.filter((r) => isReplay(r)).length, 7, 'the other seven responses must be replays');
        eq(remainingOf(await stationsOk(s), 'z-01'), 4, 'only one slot may be deducted');
        const audit = await auditOk(s, await dispSession(s));
        eq(audit.length, 1, 'only one audit entry may be appended');
        verifyFullAuditChain(audit);
      });
    },
  },
  {
    name: 'idem-persist-across-restart',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 4, ttl: 600 });
      let s1 = null; let s2 = null;
      try {
        s1 = await ctx.createServer({ seed: seed });
        const key = newKey('persist');
        const body = { zoneId: 'z-01', quantity: 2, visitorName: '重启重放' };
        const r0 = await s1.http('POST', '/api/holds', { body, headers: { 'Idempotency-Key': key } });
        eq(r0.status, 201, diag(r0));
        const dataDir = s1.dataDir;
        ensure(typeof dataDir === 'string' && dataDir.length > 0, 'restart test requires ctx.createServer() to expose server.dataDir');
        await s1.stop(); s1 = null;
        const seedB = buildSeed(ctx, { ttl: 999, stations: stdStations(), staff: [{ username: 'seedb-admin', ['pass' + 'word']: 'Seedb-pass-22546', displayName: 'Seed B', role: 'dispatcher', stationIds: [] }] });
        s2 = await ctx.createServer({ seed: seedB, dataDir: dataDir });
        const st = await stationsOk(s2);
        eq(st.length, 1, 'existing data must not be replaced by the new seed');
        eq(st[0].id, 's-01', 'original station id must survive restart');
        eq(st[0].zones[0].capacity, 4, 'original capacity must survive restart');
        eq(remainingOf(st, 'z-01'), 2, 'persisted remaining must survive restart');
        const oldDisp = await login(s2, DISP_USER, DISP_PASS);
        expectError(await loginRaw(s2, 'seedb-admin', 'Seedb-pass-22546'), 401, 'INVALID_CREDENTIALS');
        const persistedAudit = await auditOk(s2, oldDisp);
        eq(persistedAudit.length, 1, 'persisted audit count must survive restart');
        eq(persistedAudit[0].type, 'hold.created');
        verifyFullAuditChain(persistedAudit);
        const replay = await s2.http('POST', '/api/holds', { body, headers: { 'Idempotency-Key': key } });
        eq(replay.status, 201, 'idempotent replay after restart expected 201, got ' + diag(replay));
        ensure(isReplay(replay), 'replay after restart must carry the replay flag');
        eq(replay.text, r0.text, 'replay after restart must return the original body');
        eq(remainingOf(await stationsOk(s2), 'z-01'), 2, 'replay after restart must not deduct again');
        const h = await s2.http('GET', '/api/holds/' + encodeURIComponent(r0.json.holdId) + '?token=' + encodeURIComponent(r0.json.token));
        eq(h.status, 200, diag(h));
        eq(h.json.status, 'active');
      } finally {
        await safeStop(s1); await safeStop(s2);
      }
    },
  },
  {
    name: 'idem-failed-response-replay',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 2, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '失败重放');
        const key = newKey('fail');
        const c1 = await s.http('POST', '/api/holds/' + encodeURIComponent(h.holdId) + '/cancel', { body: { token: h.token }, headers: { 'Idempotency-Key': key } });
        eq(c1.status, 200, diag(c1));
        const fkey = newKey('fail2');
        const f1 = await s.http('POST', '/api/holds/' + encodeURIComponent(h.holdId) + '/cancel', { body: { token: h.token }, headers: { 'Idempotency-Key': fkey } });
        expectError(f1, 409, 'HOLD_NOT_ACTIVE');
        const before = await auditOk(s, disp);
        const f2 = await s.http('POST', '/api/holds/' + encodeURIComponent(h.holdId) + '/cancel', { body: { token: h.token }, headers: { 'Idempotency-Key': fkey } });
        eq(f2.status, 409, 'failed response replay must keep the original 409: ' + diag(f2));
        ensure(isReplay(f2), 'failed response replay must carry the replay flag');
        eq(f2.text, f1.text, 'failed response replay must return the original body');
        deep(await auditOk(s, disp), before, 'failed response replay must not append audit');
      });
    },
  },
  {
    name: 'idem-cancel-visit-replay',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 4, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const key = newKey('walk');
        const body = { zoneId: 'z-01', quantity: 2, visitorName: '重放现场' };
        const r0 = await s.http('POST', '/api/visits', { body, headers: { 'Idempotency-Key': key }, session: disp });
        eq(r0.status, 201, diag(r0));
        const r1 = await s.http('POST', '/api/visits', { body, headers: { 'Idempotency-Key': key }, session: disp });
        eq(r1.status, 201, diag(r1));
        ensure(isReplay(r1), 'walkin replay flag');
        eq(r1.text, r0.text, 'walkin replay body');
        eq(remainingOf(await stationsOk(s), 'z-01'), 2, 'walkin replay must not deduct twice');
        const ckey = newKey('wcancel');
        const c0 = await s.http('POST', '/api/visits/' + encodeURIComponent(r0.json.visitId) + '/cancel', { body: {}, headers: { 'Idempotency-Key': ckey }, session: disp });
        eq(c0.status, 200, diag(c0));
        const c1 = await s.http('POST', '/api/visits/' + encodeURIComponent(r0.json.visitId) + '/cancel', { body: {}, headers: { 'Idempotency-Key': ckey }, session: disp });
        eq(c1.status, 200, diag(c1));
        ensure(isReplay(c1), 'cancel visit replay flag');
        eq(c1.text, c0.text, 'cancel visit replay body');
        eq(remainingOf(await stationsOk(s), 'z-01'), 4, 'cancel replay must restore once');
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'walkin.created').length, 1, 'single walkin.created');
        eq(entriesOfType(audit, 'visit.cancelled').length, 1, 'single visit.cancelled');
      });
    },
  },
  {
    name: 'hold-create-basic-shape',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 12, ttl: 45 });
      await withServer(ctx, { seed }, async (s) => {
        const r = await holdCreate(s, 'z-01', 2, '预留田');
        eq(r.res.status, 201, diag(r.res));
        const h = r.res.json;
        eq(h.kind, 'hold');
        ensure(typeof h.holdId === 'string' && h.holdId.length > 0, 'holdId missing');
        ensure(typeof h.token === 'string' && h.token.length >= 1, 'token missing');
        eq(h.zoneId, 'z-01'); eq(h.stationId, 's-01'); eq(h.quantity, 2); eq(h.visitorName, '预留田'); eq(h.status, 'active');
        ensureIso(h.createdAt, 'hold.createdAt'); ensureIso(h.expiresAt, 'hold.expiresAt');
        eq(Date.parse(h.expiresAt) - Date.parse(h.createdAt), 45000, 'expiresAt must be createdAt + ttl*1000');
        eq(h.remaining, 10, 'remaining after hold');
        const g = await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId) + '?token=' + encodeURIComponent(h.token));
        eq(g.status, 200, diag(g));
        eq(g.json.status, 'active'); eq(g.json.quantity, 2);
        eq(g.json.remaining, 10);
        eq(g.json.stationId, 's-01'); eq(g.json.visitorName, '预留田');
        ensureIso(g.json.createdAt, 'hold.createdAt'); ensureIso(g.json.expiresAt, 'hold.expiresAt');
        eq(g.json.checkedInAt, null); eq(g.json.waitlistId, null);
        deep(await auditOk(s, await dispSession(s)).then((e) => e.map((x) => x.type)), ['hold.created']);
        const r2 = await holdCreate(s, 'z-01', 6, '  ' + '甲'.repeat(40) + '  ');
        eq(r2.res.status, 201, diag(r2.res)); eq(r2.res.json.kind, 'hold');
        eq(r2.res.json.visitorName, '甲'.repeat(40), 'visitorName must be trimmed');
        eq(r2.res.json.quantity, 6); eq(r2.res.json.remaining, 4);
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-01', visitorName: '缺人数' }, headers: { 'Idempotency-Key': newKey('missingqty') } }), 400, 'VALIDATION_ERROR');
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-01', quantity: 1 }, headers: { 'Idempotency-Key': newKey('missingname') } }), 400, 'VALIDATION_ERROR');
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-01', quantity: null, visitorName: '空人数' }, headers: { 'Idempotency-Key': newKey('nullqty') } }), 400, 'VALIDATION_ERROR');
      });
    },
  },
  {
    name: 'hold-validation-errors',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const bad = [
          { zoneId: 'z-01', quantity: 0, visitorName: '甲' },
          { zoneId: 'z-01', quantity: 1.5, visitorName: '甲' },
          { zoneId: 'z-01', quantity: '1', visitorName: '甲' },
          { zoneId: 'z-01', quantity: 1, visitorName: '' },
          { zoneId: 'z-01', quantity: 1, visitorName: '   ' },
          { zoneId: 'z-01', quantity: 1, visitorName: '甲'.repeat(41) },
        ];
        for (const body of bad) expectError(await s.http('POST', '/api/holds', { body, headers: { 'Idempotency-Key': newKey('bad') } }), 400, 'VALIDATION_ERROR');
        eq(remainingOf(await stationsOk(s), 'z-01'), 5, 'invalid holds must not deduct capacity');
        eq((await auditOk(s, await dispSession(s))).length, 0, 'invalid holds must not write audit');
      });
    },
  },
  {
    name: 'hold-closed-zone-and-quantity-too-large',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-08', quantity: 1, visitorName: '关闭区' }, headers: { 'Idempotency-Key': newKey('closed') } }), 409, 'ZONE_CLOSED');
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-07', quantity: 5, visitorName: '超容量' }, headers: { 'Idempotency-Key': newKey('toolarge') } }), 400, 'QUANTITY_TOO_LARGE');
        eq(remainingOf(await stationsOk(s), 'z-08'), 3);
        eq(remainingOf(await stationsOk(s), 'z-07'), 4);
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'z-08', quantity: 1, visitorName: '关闭区' }, headers: { 'Idempotency-Key': newKey('closed2') } }), 409, 'ZONE_CLOSED');
      });
    },
  },
  {
    name: 'hold-zone-not-found',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        expectError(await s.http('POST', '/api/holds', { body: { zoneId: 'nope', quantity: 1, visitorName: '无区' }, headers: { 'Idempotency-Key': newKey('nf') } }), 404, 'ZONE_NOT_FOUND');
        expectError(await s.http('POST', '/api/visits', { body: { zoneId: 'nope', quantity: 1, visitorName: '无区' }, headers: { 'Idempotency-Key': newKey('nfn') }, session: disp }), 404, 'ZONE_NOT_FOUND');
        expectError(await s.http('GET', '/api/holds/h_missing'), 404, 'HOLD_NOT_FOUND');
        expectError(await waitlistQuery(s, 'w_missing', undefined), 404, 'WAITLIST_NOT_FOUND');
      });
    },
  },
  {
    name: 'hold-waitlist-join-position-seq',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 2, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        await holdOk(s, 'z-01', 2, '满额预留');
        const r1 = await holdCreate(s, 'z-01', 1, '候补甲');
        eq(r1.res.status, 201, diag(r1.res));
        eq(r1.res.json.kind, 'waitlist'); eq(r1.res.json.status, 'waiting');
        eq(r1.res.json.position, 1); eq(r1.res.json.remaining, 0);
        const w2 = await waitlistOk(s, 'z-01', 2, '候补乙');
        eq(w2.position, 2);
        eq(remainingOf(await stationsOk(s), 'z-01'), 0, 'waitlist must not deduct capacity');
        const w1 = r1.res.json;
        const g = await waitlistState(s, w1.waitlistId, w1.token);
        eq(g.status, 'waiting'); eq(g.position, 1); eq(g.hold, null); eq(g.zoneId, 'z-01'); eq(g.stationId, 's-01');
        eq(g.visitorName, '候补甲'); eq(g.quantity, 1);
        const b = await boardOk(s, disp);
        eq(b.waitlist.length, 2);
        ok(b.waitlist[0].seq < b.waitlist[1].seq, 'waitlist seq must be strictly increasing');
        eq(b.waitlist[0].waitlistId, w1.waitlistId);
        eq(b.waitlist[1].waitlistId, w2.waitlistId);
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'waitlist.joined').length, 2);
        eq(entriesOfType(audit, 'hold.created').length, 1);
        requireAuditTypes(audit, ['hold.created', 'waitlist.joined']);
        verifyFullAuditChain(audit);
      });
    },
  },
  {
    name: 'waitlist-query-token-scope',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        await holdOk(s, 'z-01', 6, '占满甲');
        await holdOk(s, 'z-01', 4, '占满乙');
        const w = await waitlistOk(s, 'z-01', 1, '候补范围');
        expectError(await waitlistQuery(s, w.waitlistId, 'wrong-token'), 403, 'FORBIDDEN');
        expectError(await waitlistQuery(s, w.waitlistId, undefined), 403, 'FORBIDDEN');
        const disp = await dispSession(s);
        eq((await waitlistQuery(s, w.waitlistId, undefined, disp)).status, 200);
        const duty1 = await login(s, DUTY1_USER, DUTY1_PASS);
        eq((await waitlistQuery(s, w.waitlistId, undefined, duty1)).status, 200);
        const duty2 = await login(s, DUTY2_USER, DUTY2_PASS);
        expectError(await waitlistQuery(s, w.waitlistId, undefined, duty2), 403, 'FORBIDDEN');
      });
    },
  },
  {
    name: 'hold-query-token-scope',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const h = await holdOk(s, 'z-01', 1, '查询范围');
        const good = await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId) + '?token=' + encodeURIComponent(h.token));
        eq(good.status, 200, diag(good));
        eq(good.json.holdId, h.holdId);
        expectError(await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId) + '?token=wrong'), 403, 'FORBIDDEN');
        expectError(await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId)), 403, 'FORBIDDEN');
        const duty1 = await login(s, DUTY1_USER, DUTY1_PASS);
        eq((await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId), { session: duty1 })).status, 200);
        const duty2 = await login(s, DUTY2_USER, DUTY2_PASS);
        expectError(await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId), { session: duty2 }), 403, 'FORBIDDEN');
        const disp = await dispSession(s);
        eq((await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId), { session: disp })).status, 200);
      });
    },
  },
  {
    name: 'hold-cancel-releases-restores',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 2, '取消甲');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3);
        const ckey = newKey('cancelok');
        const c = await cancelHoldReq(s, h.holdId, { token: h.token, key: ckey });
        eq(c.res.status, 200, diag(c.res));
        eq(c.res.json.holdId, h.holdId); eq(c.res.json.status, 'cancelled');
        ensureIso(c.res.json.cancelledAt, 'cancel.cancelledAt');
        eq(c.res.json.remaining, 5);
        eq(remainingOf(await stationsOk(s), 'z-01'), 5, 'cancel must restore capacity');
        const replay = await cancelHoldReq(s, h.holdId, { token: h.token, key: ckey });
        eq(replay.res.status, 200, 'successful cancel replay must return the original 200: ' + diag(replay.res));
        ensure(isReplay(replay.res), 'successful cancel replay must carry the replay flag');
        eq(replay.res.text, c.res.text, 'successful cancel replay body must be identical');
        eq(remainingOf(await stationsOk(s), 'z-01'), 5, 'cancel replay must not release capacity twice');
        const g = await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId) + '?token=' + encodeURIComponent(h.token));
        eq(g.json.status, 'cancelled');
        const audit = await auditOk(s, disp);
        const cancelled = entriesOfType(audit, 'hold.cancelled');
        eq(cancelled.length, 1, 'cancel replay must not append another hold.cancelled');
        eq(cancelled[0].payload.holdId, h.holdId);
        eq(audit.length, 2);
        verifyFullAuditChain(audit);
      });
    },
  },
  {
    name: 'hold-cancel-errors',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 1 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '取消错误');
        const c = await cancelHoldOk(s, h.holdId, { token: h.token });
        eq(c.status, 'cancelled');
        expectError((await cancelHoldReq(s, h.holdId, { token: h.token })).res, 409, 'HOLD_NOT_ACTIVE');
        expectError((await cancelHoldReq(s, 'h_missing', { token: h.token })).res, 404, 'HOLD_NOT_FOUND');
        const hActive = await holdOk(s, 'z-01', 1, '取消权限');
        expectError((await cancelHoldReq(s, hActive.holdId, { token: 'wrong' })).res, 403, 'FORBIDDEN');
        const duty2 = await login(s, DUTY2_USER, DUTY2_PASS);
        expectError((await cancelHoldReq(s, hActive.holdId, { session: duty2 })).res, 403, 'FORBIDDEN');
        const stillActive = await s.http('GET', '/api/holds/' + encodeURIComponent(hActive.holdId) + '?token=' + encodeURIComponent(hActive.token));
        eq(stillActive.json.status, 'active', 'rejected cancels must not change the active hold');
        await cancelHoldOk(s, hActive.holdId, { session: disp });
        const h2 = await holdOk(s, 'z-01', 1, '过期取消');
        await poll(ctx, 'hold h2 to expire', async () => {
          const g = await s.http('GET', '/api/holds/' + encodeURIComponent(h2.holdId) + '?token=' + encodeURIComponent(h2.token));
          return g.status === 200 && g.json.status === 'expired';
        }, 6000, 80);
        expectError((await cancelHoldReq(s, h2.holdId, { token: h2.token })).res, 409, 'HOLD_EXPIRED');
        eq(remainingOf(await stationsOk(s), 'z-01'), 10, 'all holds released');
      });
    },
  },
  {
    name: 'board-shapes-and-ordering',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h1 = await holdOk(s, 'z-01', 2, '看板甲');
        await ctx.sleep(15);
        const h2 = await holdOk(s, 'z-01', 1, '看板乙');
        const v = await walkinOk(s, disp, 'z-04', 2, '看板现场');
        const b = await boardOk(s, disp);
        ok(Array.isArray(b.stations) && b.stations.length === 3, 'board must include stations');
        ok(Array.isArray(b.activeHolds) && b.activeHolds.length === 2, 'board activeHolds');
        ok(Array.isArray(b.waitlist) && b.waitlist.length === 0, 'board waitlist empty');
        ok(Array.isArray(b.activeVisits) && b.activeVisits.length === 1, 'board activeVisits');
        ok(Array.isArray(b.conflicts) && b.conflicts.length === 0, 'board conflicts');
        ok(Array.isArray(b.notifications) && b.notifications.length === 0, 'board notifications');
        ensureIso(b.serverTime, 'board.serverTime');
        eq(b.activeHolds[0].holdId, h1.holdId, 'activeHolds must be sorted by expiresAt ascending');
        eq(b.activeHolds[1].holdId, h2.holdId);
        ensure(Date.parse(b.activeHolds[0].expiresAt) <= Date.parse(b.activeHolds[1].expiresAt), 'activeHolds expiresAt order');
        eq(b.activeVisits[0].visitId, v.visitId); eq(b.activeVisits[0].kind, 'walkin'); eq(b.activeVisits[0].quantity, 2);
        for (const h of b.activeHolds) { eq(h.status, 'active'); ensure(typeof h.visitorName === 'string' && h.visitorName.length > 0, 'visitorName'); ensureIso(h.createdAt, 'hold.createdAt'); ensureIso(h.expiresAt, 'hold.expiresAt'); ok('waitlistId' in h, 'activeHolds.waitlistId key required'); }
        checkAccounting(b.stations, b);
      });
    },
  },
  {
    name: 'board-scope-duty-and-dispatcher',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const duty1 = await login(s, DUTY1_USER, DUTY1_PASS);
        const duty2 = await login(s, DUTY2_USER, DUTY2_PASS);
        const disp = await dispSession(s);
        const b1 = await boardOk(s, duty1);
        deep(b1.stations.map((x) => x.id).sort(), ['s-01', 's-02'], 'duty1 must see only assigned stations');
        const b2 = await boardOk(s, duty2);
        deep(b2.stations.map((x) => x.id), ['s-03'], 'duty2 must see only s-03');
        expectError(await s.http('GET', '/api/board?stationId=s-03', { session: duty1 }), 403, 'FORBIDDEN');
        const bd = await boardOk(s, disp);
        eq(bd.stations.length, 3, 'dispatcher sees all stations');
        const bd1 = await boardOk(s, disp, 's-01');
        eq(bd1.stations.length, 1); eq(bd1.stations[0].id, 's-01');
        expectError(await s.http('GET', '/api/board'), 401, 'UNAUTHENTICATED');
      });
    },
  },
  {
    name: 'audit-scope-duty-and-dispatcher',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        await holdOk(s, 'z-01', 1, '审计范围甲');
        await holdOk(s, 'z-06', 1, '审计范围丙');
        const duty1 = await login(s, DUTY1_USER, DUTY1_PASS);
        const duty2 = await login(s, DUTY2_USER, DUTY2_PASS);
        const a1 = await auditOk(s, duty1);
        ensure(a1.length >= 1, 'duty1 audit not empty');
        deep([...new Set(a1.map((e) => e.stationId))].sort(), ['s-01'], 'duty1 must only receive s-01/s-02 entries (only s-01 had events)');
        verifySubAuditChain(a1);
        const a2 = await auditOk(s, duty2);
        ensure(a2.length >= 1 && a2.every((e) => e.stationId === 's-03'), 'duty2 must only receive s-03 entries');
        expectError(await s.http('GET', '/api/audit?stationId=s-03', { session: duty1 }), 403, 'FORBIDDEN');
        const ad = await auditOk(s, disp);
        eq(ad.length, 2, 'dispatcher sees both entries');
        eq((await auditOk(s, disp, { stationId: 's-03' })).length, 1);
        expectError(await s.http('GET', '/api/audit'), 401, 'UNAUTHENTICATED');
      });
    },
  },

  {
    name: 'concurrent-100-holds-exact-capacity',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 12, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const results = await Promise.all(Array.from({ length: 100 }, (_, i) => holdCreate(s, 'z-01', 1, '并发抢位' + i)));
        for (const r of results) eq(r.res.status, 201, diag(r.res));
        const holds = results.filter((r) => r.res.json.kind === 'hold').map((r) => r.res.json);
        const waits = results.filter((r) => r.res.json.kind === 'waitlist').map((r) => r.res.json);
        eq(holds.length, 12, 'exactly capacity holds must succeed');
        eq(waits.length, 88, 'the remaining requests must be waitlisted');
        eq(new Set(holds.map((h) => h.holdId)).size, 12, 'hold ids unique');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0, 'remaining must be exactly zero, never negative');
        const disp = await dispSession(s);
        const b = await boardOk(s, disp);
        eq(b.activeHolds.length, 12);
        eq(b.waitlist.length, 88);
        const seqs = b.waitlist.map((w) => w.seq);
        for (let i = 1; i < seqs.length; i += 1) ensure(seqs[i] > seqs[i - 1], 'waitlist seq must be strictly increasing in board order');
        checkAccounting(b.stations, b);
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'hold.created').length, 12);
        eq(entriesOfType(audit, 'waitlist.joined').length, 88);
        eq(audit.length, 100, 'exactly one audit entry per request');
        requireAuditTypes(audit, ['hold.created', 'waitlist.joined']);
        verifyFullAuditChain(audit);
      });
    },
  },
  {
    name: 'concurrent-last-three-exact',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 5, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        await holdOk(s, 'z-01', 1, '预置甲');
        await holdOk(s, 'z-01', 1, '预置乙');
        eq(remainingOf(await stationsOk(s), 'z-01'), 3);
        const results = await Promise.all(Array.from({ length: 20 }, (_, i) => holdCreate(s, 'z-01', 1, '抢最后三席' + i)));
        for (const r of results) eq(r.res.status, 201, diag(r.res));
        const holds = results.filter((r) => r.res.json.kind === 'hold');
        const waits = results.filter((r) => r.res.json.kind === 'waitlist');
        eq(holds.length, 3, 'exactly the three remaining slots must succeed');
        eq(waits.length, 17, 'the other seventeen requests must be waitlisted');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        const b = await boardOk(s, await dispSession(s));
        eq(b.activeHolds.length, 5, 'two prefilled holds plus three new');
        eq(b.waitlist.length, 17);
        checkAccounting(b.stations, b);
      });
    },
  },
  {
    name: 'concurrent-waitlist-order-and-positions',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 1, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const results = await Promise.all(Array.from({ length: 40 }, (_, i) => holdCreate(s, 'z-01', 1, '候补并发' + i)));
        for (const r of results) eq(r.res.status, 201, diag(r.res));
        const holds = results.filter((r) => r.res.json.kind === 'hold');
        const waits = results.filter((r) => r.res.json.kind === 'waitlist').map((r) => r.res.json);
        eq(holds.length, 1); eq(waits.length, 39);
        const disp = await dispSession(s);
        const b = await boardOk(s, disp);
        eq(b.waitlist.length, 39);
        const ordered = b.waitlist.slice().sort((a, c) => a.seq - c.seq);
        for (let i = 1; i < ordered.length; i += 1) ensure(ordered[i].seq > ordered[i - 1].seq, 'seq strictly increasing');
        const tokens = new Map(waits.map((w) => [w.waitlistId, w.token]));
        for (let i = 0; i < ordered.length; i += 1) {
          const w = ordered[i];
          const st = await waitlistState(s, w.waitlistId, tokens.get(w.waitlistId));
          eq(st.position, i + 1, 'position must equal the 1-based rank by seq');
          eq(st.status, 'waiting');
        }
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'waitlist.joined').length, 39);
        eq(entriesOfType(audit, 'hold.created').length, 1);
        for (const w of waits) {
          const j = audit.find((e) => e.type === 'waitlist.joined' && e.payload.waitlistId === w.waitlistId);
          ensure(j, 'waitlist.joined entry missing for ' + w.waitlistId);
        }
      });
    },
  },
  {
    name: 'concurrent-audit-counts-exact',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 8, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const results = await Promise.all(Array.from({ length: 40 }, (_, i) => holdCreate(s, 'z-01', 1, '审计并发' + i)));
        for (const r of results) eq(r.res.status, 201, diag(r.res));
        eq(results.filter((r) => r.res.json.kind === 'hold').length, 8);
        eq(results.filter((r) => r.res.json.kind === 'waitlist').length, 32);
        const audit = await auditOk(s, await dispSession(s));
        eq(audit.length, 40, 'no missing and no duplicate audit entries');
        eq(entriesOfType(audit, 'hold.created').length, 8);
        eq(entriesOfType(audit, 'waitlist.joined').length, 32);
        requireAuditTypes(audit, ['hold.created', 'waitlist.joined']);
        verifyFullAuditChain(audit);
      });
    },
  },
  {
    name: 'concurrent-mixed-holds-and-walkins',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 6, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const holdPromises = Array.from({ length: 30 }, (_, i) => holdCreate(s, 'z-01', 1, '混合预留' + i));
        const visitPromises = Array.from({ length: 20 }, (_, i) => walkinCreate(s, disp, 'z-01', 1, '混合现场' + i));
        const holdResults = await Promise.all(holdPromises);
        const visitResults = await Promise.all(visitPromises);
        for (const r of holdResults) ensure(r.res.status === 201 && (r.res.json.kind === 'hold' || r.res.json.kind === 'waitlist'), diag(r.res));
        for (const r of visitResults) ensure(r.res.status === 201 || r.res.status === 409, diag(r.res));
        for (const r of visitResults) if (r.res.status === 409) expectError(r.res, 409, 'INSUFFICIENT_CAPACITY');
        const holds = holdResults.filter((r) => r.res.json.kind === 'hold').length;
        const walkins = visitResults.filter((r) => r.res.status === 201).length;
        eq(holds + walkins, 6, 'total consumed slots must equal capacity exactly');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0, 'no oversell under mixed concurrency');
        const b = await boardOk(s, disp);
        eq(b.activeHolds.length, holds);
        eq(b.activeVisits.length, walkins);
        eq(b.waitlist.length, 30 - holds);
        checkAccounting(b.stations, b);
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'hold.created').length, holds);
        eq(entriesOfType(audit, 'walkin.created').length, walkins);
        eq(entriesOfType(audit, 'waitlist.joined').length, 30 - holds);
        verifyFullAuditChain(audit);
      });
    },
  },
  {
    name: 'expiry-auto-release-status-audit',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 2, ttl: 2 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 2, '到期甲');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        await sleepPastIso(ctx, h.expiresAt, 500);
        await poll(ctx, 'hold expiry', async () => {
          const g = await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId) + '?token=' + encodeURIComponent(h.token));
          return g.status === 200 && g.json.status === 'expired';
        }, 6000, 80);
        eq(remainingOf(await stationsOk(s), 'z-01'), 2, 'expired hold must release capacity');
        const audit = await auditOk(s, disp);
        const expired = entriesOfType(audit, 'hold.expired');
        eq(expired.length, 1); eq(expired[0].payload.holdId, h.holdId); eq(expired[0].payload.quantity, 2);
        assertAuditPayload(expired[0]);
        eq(expired[0].actor.kind === 'system' || expired[0].actor.kind === 'queue' || expired[0].actor.kind === 'staff', true);
        verifyFullAuditChain(audit);
      });
    },
  },
  {
    name: 'expiry-released-by-read-without-sweep',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 2, ttl: 2 });
      await withServer(ctx, { seed, sweepMs: 60000 }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 2, '读路径到期');
        const w = await waitlistOk(s, 'z-01', 1, '读路径递补');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        await sleepPastIso(ctx, h.expiresAt, 250);
        const stations = await stationsOk(s);
        ensure([1, 2].includes(remainingOf(stations, 'z-01')), 'read must release the expired hold even when the periodic sweep is disabled: got ' + remainingOf(stations, 'z-01'));
        const st = await poll(ctx, 'read-triggered expiry must promote the waitlist', async () => {
          const x = await waitlistState(s, w.waitlistId, w.token);
          return x.status === 'promoted' ? x : false;
        }, 5000, 60);
        eq(remainingOf(await stationsOk(s), 'z-01'), 1, 'after the promoted hold consumes one slot, one slot remains');
        const g = await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId) + '?token=' + encodeURIComponent(h.token));
        eq(g.json.status, 'expired');
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'hold.expired').length, 1, 'read-triggered expiry must write hold.expired audit');
        eq(entriesOfType(audit, 'waitlist.promoted').length, 1, 'read-triggered expiry must promote once');
        requireAuditTypes(audit, ['hold.expired', 'waitlist.promoted']);
        eq(st.hold.status, 'active');
        const notes = await notificationsOk(s, disp);
        eq(notes.length, 1); eq(notes[0].eventId, 'notif:' + w.waitlistId);
      });
    },
  },
  {
    name: 'promotion-on-expiry-shape-notification',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 1, ttl: 2 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '到期释放');
        const w = await waitlistOk(s, 'z-01', 1, '候补递补');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        const promoted = await poll(ctx, 'waitlist promotion after expiry', async () => {
          const st = await waitlistState(s, w.waitlistId, w.token);
          return st.status === 'promoted' ? st : false;
        }, 8000, 80);
        ensure(promoted.hold && typeof promoted.hold.holdId === 'string', 'promoted waitlist must expose its hold');
        eq(promoted.hold.status, 'active');
        ensureIso(promoted.hold.expiresAt, 'promoted hold expiresAt');
        eq(promoted.position, null);
        const b = await boardOk(s, disp);
        const ph = b.activeHolds.find((x) => x.holdId === promoted.hold.holdId);
        ensure(ph, 'promoted hold must appear in board.activeHolds');
        eq(ph.waitlistId, w.waitlistId);
        eq(ph.visitorName, '候补递补'); eq(ph.quantity, 1);
        eq(Date.parse(ph.expiresAt) - Date.parse(ph.createdAt), 2000, 'promoted hold must get a fresh TTL');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0, 'promoted hold consumes the released slot');
        const notes = await notificationsOk(s, disp);
        eq(notes.length, 1, 'exactly one notification');
        eq(notes[0].eventId, 'notif:' + w.waitlistId);
        eq(notes[0].type, 'waitlist.promoted'); eq(notes[0].waitlistId, w.waitlistId); eq(notes[0].holdId, promoted.hold.holdId);
        eq(notes[0].zoneId, 'z-01'); eq(notes[0].stationId, 's-01');
        const audit = await auditOk(s, disp);
        requireAuditTypes(audit, ['hold.created', 'waitlist.joined', 'hold.expired', 'waitlist.promoted']);
        eq(entriesOfType(audit, 'hold.expired').length, 1);
        eq(entriesOfType(audit, 'waitlist.promoted').length, 1);
        const promotedAudit = entriesOfType(audit, 'waitlist.promoted')[0];
        eq(promotedAudit.payload.waitlistId, w.waitlistId);
        eq(promotedAudit.payload.holdId, promoted.hold.holdId);
        eq(entriesOfType(audit, 'hold.created').length, 2, 'original hold plus promoted hold');
      });
    },
  },
  {
    name: 'promotion-head-blocked-not-skipped',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 3, ttl: 600 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const h1 = await holdOk(s, 'z-01', 2, '占二');
        const h2 = await holdOk(s, 'z-01', 1, '占一');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        const w1 = await waitlistOk(s, 'z-01', 3, '队首三人');
        const w2 = await waitlistOk(s, 'z-01', 1, '后面一人');
        await cancelHoldOk(s, h1.holdId, { token: h1.token });
        eq(remainingOf(await stationsOk(s), 'z-01'), 2);
        await ctx.sleep(500);
        let st1 = await waitlistState(s, w1.waitlistId, w1.token);
        let st2 = await waitlistState(s, w2.waitlistId, w2.token);
        eq(st1.status, 'waiting', 'head waitlist must not be promoted when it cannot fit');
        eq(st2.status, 'waiting', 'a smaller later waitlist must not jump ahead of the blocked head');
        eq(st2.position, 2);
        eq((await notificationsOk(s, disp)).length, 0, 'no notification before any promotion');
        let b = await boardOk(s, disp);
        eq(b.activeHolds.length, 1, 'only h2 remains active');
        eq(b.waitlist.length, 2);
        await cancelHoldOk(s, h2.holdId, { token: h2.token });
        st1 = await poll(ctx, 'head waitlist promotion once three slots free', async () => {
          const x = await waitlistState(s, w1.waitlistId, w1.token);
          return x.status === 'promoted' ? x : false;
        }, 5000, 60);
        eq(st1.position, null);
        st2 = await waitlistState(s, w2.waitlistId, w2.token);
        eq(st2.status, 'waiting', 'second waitlist cannot fit because the head took all three slots');
        eq(st2.position, 1);
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        b = await boardOk(s, disp);
        const w1b = b.waitlist.find((x) => x.waitlistId === w1.waitlistId);
        ensure(w1b && w1b.status === 'promoted' && typeof w1b.promotedHoldId === 'string' && w1b.promotedHoldId.length > 0, 'promoted waitlist must expose promotedHoldId in board');
        eq(w1b.promotedHoldId, st1.hold.holdId);
        const w2b = b.waitlist.find((x) => x.waitlistId === w2.waitlistId);
        ensure(w2b && w2b.status === 'waiting' && w2b.promotedHoldId === null, 'waiting waitlist must expose promotedHoldId null');
        eq((await notificationsOk(s, disp)).length, 1);
        eq((await notificationsOk(s, disp))[0].waitlistId, w1.waitlistId);
        checkAccounting(b.stations, b);
      });
    },
  },
  {
    name: 'promotion-continuous-until-head-blocked',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 4, ttl: 600 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 4, '占满四席');
        const w1 = await waitlistOk(s, 'z-01', 1, '候补一');
        const w2 = await waitlistOk(s, 'z-01', 1, '候补二');
        const w3 = await waitlistOk(s, 'z-01', 3, '候补三');
        await cancelHoldOk(s, h.holdId, { token: h.token });
        await poll(ctx, 'continuous promotions until the head cannot fit', async () => {
          const a = await waitlistState(s, w1.waitlistId, w1.token);
          const b2 = await waitlistState(s, w2.waitlistId, w2.token);
          return a.status === 'promoted' && b2.status === 'promoted';
        }, 6000, 60);
        const st3 = await waitlistState(s, w3.waitlistId, w3.token);
        eq(st3.status, 'waiting', 'third waitlist needs three slots and must stay waiting after two promotions');
        eq(st3.position, 1);
        eq(remainingOf(await stationsOk(s), 'z-01'), 2, 'two slots remain but the blocked head needs three');
        const b = await boardOk(s, disp);
        eq(b.activeHolds.length, 2);
        const totalQty = b.activeHolds.reduce((n, x) => n + x.quantity, 0);
        eq(totalQty, 2);
        eq(b.waitlist.filter((x) => x.status === 'waiting').length, 1);
        const w3b = b.waitlist.find((x) => x.waitlistId === w3.waitlistId);
        eq(w3b.status, 'waiting'); eq(w3b.promotedHoldId, null);
        eq((await notificationsOk(s, disp)).length, 2);
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'waitlist.promoted').length, 2);
        eq(entriesOfType(audit, 'hold.created').length, 3, 'original hold plus two promoted holds');
        checkAccounting(b.stations, b);
      });
    },
  },
  {
    name: 'promotion-after-cancel-promoted-hold',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 1, ttl: 600 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '首占');
        const w1 = await waitlistOk(s, 'z-01', 1, '候补甲');
        const w2 = await waitlistOk(s, 'z-01', 1, '候补乙');
        await cancelHoldOk(s, h.holdId, { token: h.token });
        await poll(ctx, 'w1 promoted', async () => (await waitlistState(s, w1.waitlistId, w1.token)).status === 'promoted', 5000, 60);
        let b = await boardOk(s, disp);
        eq(b.activeHolds.length, 1);
        const promotedHoldId = b.activeHolds[0].holdId;
        eq(b.activeHolds[0].waitlistId, w1.waitlistId);
        await cancelHoldOk(s, promotedHoldId, { session: disp });
        const st1 = await poll(ctx, 'w1 expired after its promoted hold is cancelled', async () => {
          const x = await waitlistState(s, w1.waitlistId, w1.token);
          return x.status === 'expired' ? x : false;
        }, 5000, 60);
        eq(st1.hold ? st1.hold.status : 'cancelled', 'cancelled');
        const st2 = await poll(ctx, 'w2 promoted after w1 hold cancel', async () => {
          const x = await waitlistState(s, w2.waitlistId, w2.token);
          return x.status === 'promoted' ? x : false;
        }, 5000, 60);
        eq(st2.position, null);
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        b = await boardOk(s, disp);
        eq(b.activeHolds.length, 1); eq(b.activeHolds[0].waitlistId, w2.waitlistId);
        const audit = await auditOk(s, disp);
        const expired = entriesOfType(audit, 'waitlist.expired');
        eq(expired.length, 1); eq(expired[0].payload.waitlistId, w1.waitlistId); eq(expired[0].payload.reason, 'cancelled');
        eq(entriesOfType(audit, 'waitlist.promoted').length, 2);
        eq((await notificationsOk(s, disp)).length, 2);
      });
    },
  },
  {
    name: 'promotion-after-walkin-cancel',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 1, ttl: 600 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const v = await walkinOk(s, disp, 'z-01', 1, '现场占满');
        const w = await waitlistOk(s, 'z-01', 1, '候补等位');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        await cancelVisitOk(s, disp, v.visitId, {});
        const st = await poll(ctx, 'waitlist promoted after walkin cancel', async () => {
          const x = await waitlistState(s, w.waitlistId, w.token);
          return x.status === 'promoted' ? x : false;
        }, 5000, 60);
        ensure(st.hold && st.hold.holdId, 'promoted hold id');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0, 'after promotion the released slot is consumed again');
        const b = await boardOk(s, disp);
        eq(b.activeHolds.length, 1); eq(b.activeHolds[0].waitlistId, w.waitlistId);
        eq(b.activeVisits.length, 0);
        const audit = await auditOk(s, disp);
        requireAuditTypes(audit, ['walkin.created', 'visit.cancelled', 'waitlist.promoted', 'hold.created']);
        eq(entriesOfType(audit, 'waitlist.promoted').length, 1);
        const notes = await notificationsOk(s, disp);
        eq(notes.length, 1); eq(notes[0].eventId, 'notif:' + w.waitlistId);
      });
    },
  },
  {
    name: 'expiry-promoted-hold-expires-promotes-next',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 1, ttl: 2 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '初始预留');
        const w1 = await waitlistOk(s, 'z-01', 1, '第一候补');
        const w2 = await waitlistOk(s, 'z-01', 1, '第二候补');
        await cancelHoldOk(s, h.holdId, { token: h.token });
        const p1 = await poll(ctx, 'w1 promoted', async () => {
          const x = await waitlistState(s, w1.waitlistId, w1.token);
          return x.status === 'promoted' ? x : false;
        }, 5000, 60);
        await poll(ctx, 'w2 promoted after promoted hold expires', async () => {
          const x = await waitlistState(s, w2.waitlistId, w2.token);
          return x.status === 'promoted' ? x : false;
        }, 10000, 80);
        const st1 = await waitlistState(s, w1.waitlistId, w1.token);
        eq(st1.status, 'expired', 'first promoted waitlist must expire when its hold expires');
        eq(st1.hold.status, 'expired');
        eq(st1.hold.holdId, p1.hold.holdId);
        eq(remainingOf(await stationsOk(s), 'z-01'), 0, 'second promoted hold consumes the slot');
        const notes = await notificationsOk(s, disp);
        eq(notes.length, 2, 'one notification per promoted waitlist');
        eq(notes.filter((n) => n.eventId === 'notif:' + w1.waitlistId).length, 1);
        eq(notes.filter((n) => n.eventId === 'notif:' + w2.waitlistId).length, 1);
        const audit = await auditOk(s, disp);
        const wexp = entriesOfType(audit, 'waitlist.expired');
        eq(wexp.length, 1); eq(wexp[0].payload.waitlistId, w1.waitlistId); eq(wexp[0].payload.reason, 'expired');
        eq(entriesOfType(audit, 'waitlist.promoted').length, 2);
        eq(entriesOfType(audit, 'hold.expired').length, 1, 'only the promoted hold expires; the initial hold was cancelled');
        const b = await boardOk(s, disp);
        eq(b.activeHolds.length, 1); eq(b.activeHolds[0].waitlistId, w2.waitlistId);
        checkAccounting(b.stations, b);
      });
    },
  },

  {
    name: 'checkin-active-hold-creates-visit',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 3, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 2, '核验入场甲');
        eq(remainingOf(await stationsOk(s), 'z-01'), 1);
        const r = await checkinReq(s, disp, h.holdId);
        eq(r.res.status, 201, diag(r.res));
        const v = r.res.json;
        ensure(typeof v.visitId === 'string' && v.visitId.length > 0, 'visitId missing');
        eq(v.holdId, h.holdId); eq(v.zoneId, 'z-01'); eq(v.stationId, 's-01'); eq(v.quantity, 2);
        eq(v.visitorName, '核验入场甲'); eq(v.status, 'checked_in');
        ensureIso(v.checkedInAt, 'checkin.checkedInAt');
        eq(v.remaining, 1, 'checkin must not change remaining');
        const g = await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId), { session: disp });
        eq(g.status, 200, diag(g));
        eq(g.json.status, 'checked_in'); ensureIso(g.json.checkedInAt, 'hold.checkedInAt');
        eq(remainingOf(await stationsOk(s), 'z-01'), 1);
        const b = await boardOk(s, disp);
        eq(b.activeHolds.length, 0, 'checked-in hold must no longer be active');
        eq(b.activeVisits.length, 1);
        eq(b.activeVisits[0].visitId, v.visitId); eq(b.activeVisits[0].holdId, h.holdId);
        eq(b.activeVisits[0].kind, 'reservation'); eq(b.activeVisits[0].quantity, 2);
        checkAccounting(b.stations, b);
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'checkin.created').length, 1);
        const e = entriesOfType(audit, 'checkin.created')[0];
        eq(e.payload.visitId, v.visitId); eq(e.payload.holdId, h.holdId); eq(e.payload.quantity, 2);
        verifyFullAuditChain(audit);
      });
    },
  },
  {
    name: 'checkin-idem-retry-same-key',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 3, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '核验重试');
        const key = newKey('ck');
        const r0 = await checkinReq(s, disp, h.holdId, key);
        eq(r0.res.status, 201, diag(r0.res));
        const r1 = await checkinReq(s, disp, h.holdId, key);
        eq(r1.res.status, 201, diag(r1.res));
        ensure(isReplay(r1.res), 'checkin retry must be marked as a replay');
        eq(r1.res.text, r0.res.text, 'checkin retry must return the original body');
        const b = await boardOk(s, disp);
        eq(b.activeVisits.length, 1, 'retry must not create a second visit');
        eq(remainingOf(await stationsOk(s), 'z-01'), 2);
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'checkin.created').length, 1);
        eq(audit.length, 2, 'only hold.created and checkin.created');
      });
    },
  },
  {
    name: 'checkin-already-checked-in-conflict',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 3, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '重复核验');
        await checkinOk(s, disp, h.holdId);
        const r = await checkinReq(s, disp, h.holdId);
        expectError(r.res, 409, 'HOLD_ALREADY_CHECKED_IN');
        expectError((await cancelHoldReq(s, h.holdId, { session: disp })).res, 409, 'HOLD_NOT_ACTIVE');
        eq((await conflictsOk(s, disp)).length, 0, 'already-checked-in is not logged as an offline conflict');
        const b = await boardOk(s, disp);
        eq(b.activeVisits.length, 1);
        eq(remainingOf(await stationsOk(s), 'z-01'), 2);
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'checkin.created').length, 1);
        eq(audit.length, 2);
      });
    },
  },
  {
    name: 'checkin-cancelled-conflict-and-retry',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 3, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 2, '离线冲突取消');
        await cancelHoldOk(s, h.holdId, { token: h.token });
        eq(remainingOf(await stationsOk(s), 'z-01'), 3);
        const key = newKey('ckc');
        const r0 = await checkinReq(s, disp, h.holdId, key);
        const err = expectError(r0.res, 409, 'HOLD_CANCELLED');
        ensure(err.details && typeof err.details.conflictId === 'string' && err.details.conflictId.length > 0, 'HOLD_CANCELLED must expose details.conflictId');
        const conflictId = err.details.conflictId;
        const conflicts = await conflictsOk(s, disp);
        eq(conflicts.length, 1, 'exactly one manual-review conflict');
        const c = conflicts[0];
        eq(c.conflictId, conflictId); eq(c.holdId, h.holdId); eq(c.zoneId, 'z-01'); eq(c.stationId, 's-01');
        eq(c.quantity, 2); eq(c.visitorName, '离线冲突取消'); eq(c.reason, 'HOLD_CANCELLED');
        eq(c.staffUsername, DISP_USER); eq(c.resolved, false); ensureIso(c.attemptedAt, 'conflict.attemptedAt');
        const b = await boardOk(s, disp);
        eq(b.conflicts.length, 1); eq(b.conflicts[0].conflictId, conflictId);
        eq(b.activeVisits.length, 0, 'conflict must not create a visit');
        eq(b.activeHolds.length, 0);
        eq(remainingOf(await stationsOk(s), 'z-01'), 3, 'conflict must not release or deduct capacity');
        const audit = await auditOk(s, disp);
        const ce = entriesOfType(audit, 'checkin.conflict');
        eq(ce.length, 1); eq(ce[0].payload.conflictId, conflictId); eq(ce[0].payload.reason, 'HOLD_CANCELLED');
        eq(ce[0].payload.holdId, h.holdId); eq(ce[0].payload.quantity, 2);
        verifyFullAuditChain(audit);
        const r1 = await checkinReq(s, disp, h.holdId, key);
        eq(r1.res.status, 409, 'same-key failed replay must stay 409');
        eq(r1.res.text, r0.res.text, 'same-key failed replay body must be identical');
        ensure(isReplay(r1.res), 'same-key failed replay must be flagged');
        eq((await conflictsOk(s, disp)).length, 1, 'replay must not create a second conflict');
        eq(entriesOfType(await auditOk(s, disp), 'checkin.conflict').length, 1);
        const g = await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId) + '?token=' + encodeURIComponent(h.token));
        eq(g.json.status, 'cancelled', 'cancelled hold must not be overwritten by the offline checkin');
      });
    },
  },
  {
    name: 'checkin-expired-conflict-and-retry',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 1, ttl: 2 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '离线冲突过期');
        await sleepPastIso(ctx, h.expiresAt, 300);
        await poll(ctx, 'hold expires before checkin', async () => {
          const g = await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId) + '?token=' + encodeURIComponent(h.token));
          return g.status === 200 && g.json.status === 'expired';
        }, 6000, 80);
        const r0 = await checkinReq(s, disp, h.holdId);
        const err = expectError(r0.res, 409, 'HOLD_EXPIRED');
        ensure(err.details && typeof err.details.conflictId === 'string' && err.details.conflictId.length > 0, 'HOLD_EXPIRED must expose details.conflictId');
        const conflicts = await conflictsOk(s, disp);
        eq(conflicts.length, 1); eq(conflicts[0].reason, 'HOLD_EXPIRED'); eq(conflicts[0].conflictId, err.details.conflictId);
        eq(remainingOf(await stationsOk(s), 'z-01'), 1);
        const audit = await auditOk(s, disp);
        const ce = entriesOfType(audit, 'checkin.conflict');
        eq(ce.length, 1); eq(ce[0].payload.reason, 'HOLD_EXPIRED'); eq(ce[0].payload.holdId, h.holdId);
        verifyFullAuditChain(audit);
        eq((await boardOk(s, disp)).activeVisits.length, 0);
        const r1 = await checkinReq(s, disp, h.holdId, r0.key);
        eq(r1.res.status, 409, 'same-key expired-conflict replay must stay 409: ' + diag(r1.res));
        ensure(isReplay(r1.res), 'same-key expired-conflict replay must carry the replay flag');
        eq(r1.res.text, r0.res.text, 'same-key expired-conflict replay body must be identical');
        eq((await conflictsOk(s, disp)).length, 1, 'replay must not create a second conflict');
        eq(entriesOfType(await auditOk(s, disp), 'checkin.conflict').length, 1, 'replay must not append a second conflict audit');
      });
    },
  },
  {
    name: 'checkin-promoted-hold-fulfills-waitlist',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 1, ttl: 600 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 1, '释放者');
        const w = await waitlistOk(s, 'z-01', 1, '递补核验');
        await cancelHoldOk(s, h.holdId, { token: h.token });
        const st = await poll(ctx, 'waitlist promoted', async () => {
          const x = await waitlistState(s, w.waitlistId, w.token);
          return x.status === 'promoted' ? x : false;
        }, 5000, 60);
        const promotedHoldId = st.hold.holdId;
        const ck = await checkinReq(s, disp, promotedHoldId);
        eq(ck.res.status, 201, diag(ck.res));
        const after = await waitlistState(s, w.waitlistId, w.token);
        eq(after.status, 'fulfilled');
        eq(after.hold.status, 'checked_in'); eq(after.hold.holdId, promotedHoldId);
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        const b = await boardOk(s, disp);
        eq(b.activeHolds.length, 0);
        eq(b.activeVisits.length, 1); eq(b.activeVisits[0].holdId, promotedHoldId);
        eq(b.waitlist.find((x) => x.waitlistId === w.waitlistId), undefined, 'fulfilled waitlist leaves the active waitlist view');
        const audit = await auditOk(s, disp);
        requireAuditTypes(audit, ['hold.cancelled', 'waitlist.promoted', 'checkin.created', 'waitlist.fulfilled']);
        eq(entriesOfType(audit, 'waitlist.fulfilled').length, 1);
        const wf = entriesOfType(audit, 'waitlist.fulfilled')[0];
        eq(wf.payload.waitlistId, w.waitlistId); eq(wf.payload.holdId, promotedHoldId);
        eq(wf.payload.visitId, ck.res.json.visitId);
        eq((await notificationsOk(s, disp)).length, 1, 'notification count stays one after checkin');
        checkAccounting(b.stations, b);
      });
    },
  },
  {
    name: 'checkin-scope-duty-cross-station',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const duty1 = await login(s, DUTY1_USER, DUTY1_PASS);
        const duty2 = await login(s, DUTY2_USER, DUTY2_PASS);
        const h = await holdOk(s, 'z-01', 1, '跨站核验');
        const cross = await checkinReq(s, duty2, h.holdId);
        expectError(cross.res, 403, 'FORBIDDEN');
        const g = await s.http('GET', '/api/holds/' + encodeURIComponent(h.holdId), { session: disp });
        eq(g.status, 200); eq(g.json.status, 'active', 'rejected cross-station checkin must not change the hold');
        expectError((await walkinCreate(s, duty2, 'z-01', 1, '跨站现场')).res, 403, 'FORBIDDEN');
        const own = await checkinReq(s, duty1, h.holdId);
        eq(own.res.status, 201, diag(own.res));
        const h2 = await holdOk(s, 'z-06', 1, '调度全站');
        const byDisp = await checkinReq(s, disp, h2.holdId);
        eq(byDisp.res.status, 201, diag(byDisp.res));
        eq(entriesOfType(await auditOk(s, disp), 'checkin.created').length, 2);
      });
    },
  },
  {
    name: 'notifications-and-conflicts-scope',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 600 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const duty1 = await login(s, DUTY1_USER, DUTY1_PASS);
        const duty2 = await login(s, DUTY2_USER, DUTY2_PASS);
        const fill = await holdOk(s, 'z-01', 6, '满额甲');
        const fill2 = await holdOk(s, 'z-01', 4, '满额乙');
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        const w = await waitlistOk(s, 'z-01', 1, '候补通知');
        await cancelHoldOk(s, fill.holdId, { token: fill.token });
        await cancelHoldOk(s, fill2.holdId, { token: fill2.token });
        await poll(ctx, 'promotion notification exists', async () => (await notificationsOk(s, disp)).length === 1, 5000, 60);
        const h = await holdOk(s, 'z-01', 1, '冲突通知');
        await cancelHoldOk(s, h.holdId, { token: h.token });
        expectError((await checkinReq(s, disp, h.holdId)).res, 409, 'HOLD_CANCELLED');
        const n1 = await notificationsOk(s, duty1);
        eq(n1.length, 1, 'duty1 must see the s-01 notification'); eq(n1[0].stationId, 's-01');
        eq(n1[0].eventId, 'notif:' + w.waitlistId);
        eq((await notificationsOk(s, duty2)).length, 0, 'duty2 must not see s-01 notifications');
        expectError(await s.http('GET', '/api/notifications?stationId=s-01', { session: duty2 }), 403, 'FORBIDDEN');
        expectError(await s.http('GET', '/api/conflicts?stationId=s-01', { session: duty2 }), 403, 'FORBIDDEN');
        const c1 = await conflictsOk(s, duty1);
        eq(c1.length, 1); eq(c1[0].stationId, 's-01');
        eq((await conflictsOk(s, duty2)).length, 0);
        const dn = await notificationsOk(s, disp);
        eq(dn.length, 1);
        eq((await notificationsOk(s, disp, { zoneId: 'z-04' })).length, 0);
        eq((await notificationsOk(s, disp, { zoneId: 'z-01' })).length, 1);
        eq((await conflictsOk(s, disp)).length, 1);
        expectError(await s.http('GET', '/api/notifications'), 401, 'UNAUTHENTICATED');
        expectError(await s.http('GET', '/api/conflicts'), 401, 'UNAUTHENTICATED');
      });
    },
  },
  {
    name: 'chaos-duplicate-reorder-promotion-notifications-once',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 2, ttl: 2 });
      await withServer(ctx, { seed, sweepMs: 80, queueChaos: 'duplicate,reorder' }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 2, '混沌释放');
        const w1 = await waitlistOk(s, 'z-01', 1, '混沌候补一');
        const w2 = await waitlistOk(s, 'z-01', 2, '混沌候补二');
        await cancelHoldOk(s, h.holdId, { token: h.token });
        await poll(ctx, 'w1 promoted under chaos', async () => (await waitlistState(s, w1.waitlistId, w1.token)).status === 'promoted', 6000, 70);
        await poll(ctx, 'w2 promoted after w1 hold expiry under chaos', async () => (await waitlistState(s, w2.waitlistId, w2.token)).status === 'promoted', 12000, 80);
        await ctx.sleep(900);
        eq(remainingOf(await stationsOk(s), 'z-01'), 0);
        const notes = await notificationsOk(s, disp);
        eq(notes.length, 2, 'duplicate/reordered messages must still yield exactly two notifications');
        for (const w of [w1, w2]) {
          const mine = notes.filter((n) => n.waitlistId === w.waitlistId);
          eq(mine.length, 1, 'exactly one notification for waitlist ' + w.waitlistId);
          eq(mine[0].eventId, 'notif:' + w.waitlistId);
        }
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'waitlist.promoted').length, 2, 'no duplicate promotions');
        eq(entriesOfType(audit, 'hold.created').length, 3, 'original hold plus two promoted holds');
        eq(entriesOfType(audit, 'waitlist.expired').length, 1, 'w1 hold expiry closes w1 once');
        eq(entriesOfType(audit, 'hold.expired').length, 1);
        eq(entriesOfType(audit, 'hold.cancelled').length, 1);
        eq(entriesOfType(audit, 'waitlist.joined').length, 2);
        eq(audit.length, 10, 'no duplicated or missing audit entries under chaos');
        verifyFullAuditChain(audit);
        const b = await boardOk(s, disp);
        eq(b.activeHolds.length, 1); eq(b.activeHolds[0].waitlistId, w2.waitlistId);
        checkAccounting(b.stations, b);
      });
    },
  },
  {
    name: 'chaos-accounting-matches-board-and-stations',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 3, ttl: 2 });
      await withServer(ctx, { seed, sweepMs: 80, queueChaos: 'duplicate,reorder' }, async (s) => {
        const disp = await dispSession(s);
        const holds = [];
        for (let i = 0; i < 3; i += 1) holds.push(await holdOk(s, 'z-01', 1, '混沌满额' + i));
        const waits = [];
        for (let i = 0; i < 6; i += 1) waits.push(await waitlistOk(s, 'z-01', 1, '混沌队列' + i));
        for (const h of holds) await cancelHoldOk(s, h.holdId, { token: h.token });
        await poll(ctx, 'all six waitlists promoted once', async () => (await notificationsOk(s, disp)).length === 6, 15000, 100);
        await poll(ctx, 'final promoted holds expired and queue drained', async () => {
          const b = await boardOk(s, disp);
          return b.activeHolds.length === 0 && b.waitlist.filter((x) => x.status === 'waiting').length === 0;
        }, 15000, 120);
        await ctx.sleep(700);
        const stations = await stationsOk(s);
        eq(remainingOf(stations, 'z-01'), 3, 'all capacity returns after every promoted hold expires');
        const b = await boardOk(s, disp);
        eq(b.activeHolds.length, 0);
        eq(b.activeVisits.length, 0);
        checkAccounting(stations, b);
        const notes = await notificationsOk(s, disp);
        eq(notes.length, 6);
        eq(new Set(notes.map((n) => n.eventId)).size, 6);
        for (const w of waits) eq(notes.filter((n) => n.eventId === 'notif:' + w.waitlistId).length, 1);
        const audit = await auditOk(s, disp);
        eq(entriesOfType(audit, 'waitlist.promoted').length, 6, 'no waitlist promoted twice');
        eq(new Set(entriesOfType(audit, 'waitlist.promoted').map((e) => e.payload.waitlistId)).size, 6);
        eq(entriesOfType(audit, 'hold.created').length, 9, 'three original plus six promoted holds');
        eq(entriesOfType(audit, 'hold.cancelled').length, 3);
        eq(entriesOfType(audit, 'hold.expired').length, 6);
        eq(entriesOfType(audit, 'waitlist.expired').length, 6);
        eq(entriesOfType(audit, 'waitlist.joined').length, 6);
        eq(audit.length, 36, 'duplicate/reordered delivery must not duplicate or lose audit entries');
        verifyFullAuditChain(audit);
      });
    },
  },
  {
    name: 'audit-hash-chain-recompute',
    fn: async (ctx) => {
      const seed = buildSeed(ctx, { stations: stdStations(), ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        const h = await holdOk(s, 'z-01', 2, '链甲');
        const v = await walkinOk(s, disp, 'z-04', 1, '链现场');
        await cancelVisitOk(s, disp, v.visitId, {});
        const h2 = await holdOk(s, 'z-01', 1, '链乙');
        await cancelHoldOk(s, h2.holdId, { token: h2.token });
        await checkinOk(s, disp, h.holdId);
        const entries = await auditOk(s, disp);
        eq(entries.length, 6);
        verifyFullAuditChain(entries);
        const beforePrefix = clone(entries);
        await holdOk(s, 'z-01', 1, '链丙');
        const later = await auditOk(s, disp);
        eq(later.length, 7);
        deep(later.slice(0, 6), beforePrefix, 'existing audit entries must remain semantically identical after appending');
        verifyFullAuditChain(later);
        requireAuditTypes(later, ['hold.created', 'walkin.created', 'visit.cancelled', 'hold.cancelled', 'checkin.created']);
      });
    },
  },
  {
    name: 'audit-pagination-and-method-not-allowed',
    fn: async (ctx) => {
      const seed = oneStationSeed(ctx, { capacity: 6, ttl: 600 });
      await withServer(ctx, { seed }, async (s) => {
        const disp = await dispSession(s);
        await holdOk(s, 'z-01', 1, '分页甲');
        await holdOk(s, 'z-01', 1, '分页乙');
        await holdOk(s, 'z-01', 1, '分页丙');
        const all = await auditOk(s, disp);
        eq(all.length, 3);
        const p1 = await auditOk(s, disp, { limit: 2 });
        eq(p1.length, 2); eq(p1[0].seq, all[0].seq); eq(p1[1].seq, all[1].seq);
        deep(p1.map((e) => e.eventId), all.slice(0, 2).map((e) => e.eventId));
        const p2 = await auditOk(s, disp, { afterSeq: all[1].seq, limit: 2 });
        eq(p2.length, 1); eq(p2[0].eventId, all[2].eventId);
        for (const method of ['PUT', 'PATCH', 'DELETE']) {
          const r = await s.http(method, '/api/audit', { session: disp, body: { seq: 1, type: 'tampered' } });
          expectError(r, 405, 'METHOD_NOT_ALLOWED');
        }
        const after = await auditOk(s, disp);
        deep(after, all, 'audit must stay unchanged after rejected mutation methods');
        const anonDelete = await s.http('DELETE', '/api/audit');
        ensure(anonDelete.status === 401 || anonDelete.status === 405, 'anonymous DELETE must be rejected with 401 or 405: ' + diag(anonDelete));
        if (anonDelete.status === 405) expectError(anonDelete, 405, 'METHOD_NOT_ALLOWED');
        expectError(await s.http('DELETE', '/api/audit?stationId=s-01', { session: disp }), 405, 'METHOD_NOT_ALLOWED');
      });
    },
  },
  {
    name: 'audit-payload-fields-all-events',
    fn: async (ctx) => {
      const stations = [mkStation('s-01', 'S-01', 'All Events', 'North', [
        mkZone('z-01', 'A', 2), mkZone('z-02', 'B', 1), mkZone('z-03', 'C', 3), mkZone('z-04', 'D', 1), mkZone('z-05', 'E', 1),
      ])];
      const seed = buildSeed(ctx, { stations, ttl: 3 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const hA = await holdOk(s, 'z-01', 2, '全事件甲');
        const w1 = await waitlistOk(s, 'z-01', 1, '全事件候补甲');
        await cancelHoldOk(s, hA.holdId, { token: hA.token });
        const p1 = await poll(ctx, 'w1 promoted', async () => {
          const x = await waitlistState(s, w1.waitlistId, w1.token);
          return x.status === 'promoted' ? x : false;
        }, 5000, 60);
        await checkinOk(s, disp, p1.hold.holdId);
        const v = await walkinOk(s, disp, 'z-03', 1, '全事件现场');
        await cancelVisitOk(s, disp, v.visitId, {});
        const hC = await holdOk(s, 'z-04', 1, '全事件丙');
        const w2 = await waitlistOk(s, 'z-04', 1, '全事件候补乙');
        await cancelHoldOk(s, hC.holdId, { token: hC.token });
        const p2 = await poll(ctx, 'w2 promoted', async () => {
          const x = await waitlistState(s, w2.waitlistId, w2.token);
          return x.status === 'promoted' ? x : false;
        }, 5000, 60);
        await cancelHoldOk(s, p2.hold.holdId, { session: disp });
        await poll(ctx, 'w2 expired after cancel', async () => (await waitlistState(s, w2.waitlistId, w2.token)).status === 'expired', 5000, 60);
        const hD = await holdOk(s, 'z-05', 1, '全事件丁');
        await cancelHoldOk(s, hD.holdId, { token: hD.token });
        expectError((await checkinReq(s, disp, hD.holdId)).res, 409, 'HOLD_CANCELLED');
        const hB = await holdOk(s, 'z-02', 1, '全事件乙');
        await sleepPastIso(ctx, hB.expiresAt, 600);
        await stationsOk(s);
        await poll(ctx, 'z-02 hold expires', async () => {
          const g = await s.http('GET', '/api/holds/' + encodeURIComponent(hB.holdId) + '?token=' + encodeURIComponent(hB.token));
          return g.status === 200 && g.json.status === 'expired';
        }, 6000, 80);
        const entries = await auditOk(s, disp);
        const types = ['hold.created', 'waitlist.joined', 'hold.cancelled', 'hold.expired', 'waitlist.promoted', 'waitlist.expired', 'waitlist.fulfilled', 'walkin.created', 'visit.cancelled', 'checkin.created', 'checkin.conflict'];
        requireAuditTypes(entries, types);
        deep([...new Set(entries.map((e) => e.type))].sort(), types.slice().sort(), 'audit must contain all eleven event types and no unexpected type');
        for (const e of entries) assertAuditPayload(e);
        verifyFullAuditChain(entries);
        eq(entriesOfType(entries, 'waitlist.expired')[0].payload.reason, 'cancelled');
        eq(entriesOfType(entries, 'checkin.conflict')[0].payload.reason, 'HOLD_CANCELLED');
        eq(entriesOfType(entries, 'waitlist.fulfilled').length, 1);
        eq(entriesOfType(entries, 'waitlist.fulfilled')[0].payload.waitlistId, w1.waitlistId);
      });
    },
  },
  {
    name: 'fair-seed-random-stations-honored',
    fn: async (ctx) => {
      const rng = mulberry32(22546 + 17);
      const count = 3 + Math.floor(rng() * 3);
      const stations = [];
      const expected = new Map();
      for (let i = 0; i < count; i += 1) {
        const id = 'rs-' + String(i + 1).padStart(2, '0');
        const code = 'RS-' + String(i + 1).padStart(2, '0');
        const zs = [];
        for (let j = 0; j < 2; j += 1) {
          const zid = id + '-' + (j === 0 ? 'a' : 'b');
          const cap = 3 + Math.floor(rng() * 6);
          zs.push(mkZone(zid, j === 0 ? 'A' : 'B', cap, { accessible: j === 1, kind: j === 1 ? 'accessible' : 'general', status: j === 1 && i === count - 1 ? 'closed' : 'open' }));
          expected.set(zid, { cap: cap, status: j === 1 && i === count - 1 ? 'closed' : 'open', stationId: id });
        }
        stations.push(mkStation(id, code, 'Random Station ' + (i + 1), 'District ' + (i % 2), zs));
      }
      const seed = buildSeed(ctx, { stations, ttl: 27 });
      await withServer(ctx, { seed }, async (s) => {
        const health = await s.http('GET', '/api/health');
        eq(health.json.holdTtlSeconds, 27, 'health must reflect the random seed TTL');
        const list = await stationsOk(s);
        eq(list.length, count, 'station count must match the injected seed');
        deep(list.map((st) => st.code), stations.map((st) => st.code).sort(), 'station codes must match and be code-sorted');
        for (const st of list) {
          const src = stations.find((x) => x.id === st.id);
          ensure(src, 'unexpected station ' + st.id);
          eq(st.name, src.name); eq(st.district, src.district);
          eq(st.zones.length, 2);
          for (const z of st.zones) {
            const exp = expected.get(z.id);
            eq(z.capacity, exp.cap, 'capacity must come from the random seed for ' + z.id);
            eq(z.remaining, exp.cap, 'remaining must start at the random seed capacity');
            eq(z.status, exp.status);
          }
        }
        const openZone = list.flatMap((st) => st.zones.map((z) => ({ st: st, z: z }))).find((x) => x.z.status === 'open');
        ensure(openZone, 'at least one open zone in random seed');
        const r = await holdCreate(s, openZone.z.id, 1, '随机种子访客');
        eq(r.res.status, 201, diag(r.res));
        eq(r.res.json.kind, 'hold');
        eq(r.res.json.stationId, openZone.st.id);
        eq(remainingOf(await stationsOk(s), openZone.z.id), openZone.z.capacity - 1);
        const disp = await login(s, DISP_USER, DISP_PASS);
        eq((await boardOk(s, disp)).stations.length, count);
      });
    },
  },
  {
    name: 'fair-random-ops-bounds-and-waitlist',
    fn: async (ctx) => {
      const rng = mulberry32(99173);
      const stations = [];
      for (let i = 0; i < 2; i += 1) {
        stations.push(mkStation('f-' + (i + 1), 'F-' + (i + 1), 'Fair ' + (i + 1), 'D' + i, [
          mkZone('f-' + (i + 1) + '-a', 'A', 3 + Math.floor(rng() * 4)),
          mkZone('f-' + (i + 1) + '-b', 'B', 3 + Math.floor(rng() * 4)),
        ]));
      }
      const seed = buildSeed(ctx, { stations, ttl: 30 });
      await withServer(ctx, { seed, sweepMs: 80 }, async (s) => {
        const disp = await dispSession(s);
        const zoneIds = stations.flatMap((st) => st.zones.map((z) => z.id));
        const mine = [];
        const walkins = [];
        let waits = 0;
        for (let step = 0; step < 32; step += 1) {
          const roll = rng();
          const zoneId = zoneIds[Math.floor(rng() * zoneIds.length)];
          const before = remainingOf(await stationsOk(s), zoneId);
          if (roll < 0.40) {
            const qty = 1 + Math.floor(rng() * 3);
            const r = await holdCreate(s, zoneId, qty, '随机操作' + step);
            eq(r.res.status, 201, diag(r.res));
            if (r.res.json.kind === 'hold') {
              ensure(before >= qty, 'hold created while remaining ' + before + ' < quantity ' + qty);
              eq(r.res.json.quantity, qty);
              eq(remainingOf(await stationsOk(s), zoneId), before - qty, 'hold must deduct exactly its quantity');
              mine.push({ holdId: r.res.json.holdId, token: r.res.json.token, qty: qty, zoneId: r.res.json.zoneId });
            } else {
              eq(r.res.json.kind, 'waitlist');
              ensure(before < qty, 'waitlist returned while remaining ' + before + ' >= quantity ' + qty);
              eq(remainingOf(await stationsOk(s), zoneId), before, 'waitlist must not deduct capacity');
              ensure(isInt(r.res.json.position) && r.res.json.position >= 1, 'waitlist position');
              waits += 1;
            }
          } else if (roll < 0.55 && mine.length > 0) {
            const idx = Math.floor(rng() * mine.length);
            const h = mine[idx];
            const holdZoneBefore = remainingOf(await stationsOk(s), h.zoneId);
            const c = await cancelHoldReq(s, h.holdId, { token: h.token });
            if (c.res.status === 200) {
              const afterCancel = remainingOf(await stationsOk(s), h.zoneId);
              ensure(afterCancel >= holdZoneBefore, 'cancel must not reduce remaining');
              ensure(afterCancel <= holdZoneBefore + h.qty, 'cancel must not release more than the held quantity');
            } else {
              eq(c.res.status, 409, diag(c.res));
            }
            mine.splice(idx, 1);
          } else if (roll < 0.70 && mine.length > 0) {
            const idx = Math.floor(rng() * mine.length);
            const h = mine[idx];
            const holdZoneBefore = remainingOf(await stationsOk(s), h.zoneId);
            const c = await checkinReq(s, disp, h.holdId);
            if (c.res.status === 201) {
              eq(remainingOf(await stationsOk(s), h.zoneId), holdZoneBefore, 'checkin must keep remaining unchanged');
            } else {
              eq(c.res.status, 409, diag(c.res));
            }
            mine.splice(idx, 1);
          } else if (roll < 0.88) {
            const qty = 1 + Math.floor(rng() * 2);
            const w = await walkinCreate(s, disp, zoneId, qty, '随机现场' + step);
            if (w.res.status === 201) {
              ensure(before >= qty, 'walkin accepted while remaining ' + before + ' < quantity ' + qty);
              eq(remainingOf(await stationsOk(s), zoneId), before - qty, 'walkin must deduct exactly its quantity');
              walkins.push(w.res.json.visitId);
            } else {
              expectError(w.res, 409, 'INSUFFICIENT_CAPACITY');
              ensure(before < qty, 'walkin must not fail with INSUFFICIENT_CAPACITY when capacity was available');
            }
          } else if (walkins.length > 0) {
            const vid = walkins.shift();
            const c = await cancelVisitReq(s, disp, vid, {});
            ensure(c.res.status === 200 || c.res.status === 409, diag(c.res));
          }
          const list = await stationsOk(s);
          for (const st of list) for (const z of st.zones) {
            ensure(Number.isInteger(z.remaining) && z.remaining >= 0 && z.remaining <= z.capacity, 'remaining out of bounds after step ' + step + ': ' + z.id + ' ' + z.remaining + '/' + z.capacity);
          }
        }
        const target = zoneIds[0];
        let rem = remainingOf(await stationsOk(s), target);
        while (rem > 0) {
          const q = Math.min(6, rem);
          const fill = await holdCreate(s, target, q, '填满分区' + rem);
          eq(fill.res.status, 201, diag(fill.res));
          eq(fill.res.json.kind, 'hold');
          const next = remainingOf(await stationsOk(s), target);
          eq(next, rem - q, 'filling hold must deduct exactly its quantity');
          rem = next;
        }
        const w = await waitlistOk(s, target, 1, '确定候补');
        waits += 1;
        eq(w.kind, 'waitlist'); ensure(isInt(w.position) && w.position >= 1, 'waitlist position');
        eq(remainingOf(await stationsOk(s), target), 0, 'waitlist must not deduct capacity');
        ensure(waits >= 1, 'at least one waitlist result must be covered');
        await ctx.sleep(600);
        const list = await stationsOk(s);
        const b = await boardOk(s, disp);
        checkAccounting(list, b);
        const audit = await auditOk(s, disp);
        ensure(audit.length > 0, 'random operations must produce audit');
        verifyFullAuditChain(audit);
        eq(entriesOfType(audit, 'waitlist.joined').length, waits, 'every waitlist result must be audited');
      });
    },
  },
];

export async function runApiSuite(ctx) {
  const results = [];
  for (const t of TESTS) {
    const started = Date.now();
    let timer = null;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('test ' + t.name + ' timed out after 35000ms')), 35000);
      });
      await Promise.race([t.fn(ctx), timeout]);
      results.push({ name: t.name, ok: true, detail: 'ok (' + (Date.now() - started) + 'ms)' });
    } catch (err) {
      results.push({ name: t.name, ok: false, detail: (err && err.stack ? err.stack : String(err)).slice(0, 1200) });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const failures = results.filter((r) => !r.ok).map((r) => ({ name: r.name, detail: r.detail }));
  return { results: results, passed: passed, failed: failed, failures: failures };
}
