import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const SCHEMA_LEGACY = [
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS stations (id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL, district TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS zones (id TEXT PRIMARY KEY, station_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, accessible INTEGER NOT NULL DEFAULT 0, capacity INTEGER NOT NULL, remaining INTEGER NOT NULL, status TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS staff (username TEXT PRIMARY KEY, password_hash TEXT NOT NULL, display_name TEXT NOT NULL, role TEXT NOT NULL, station_ids TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS visits (id TEXT PRIMARY KEY, kind TEXT NOT NULL, zone_id TEXT NOT NULL, station_id TEXT NOT NULL, quantity INTEGER NOT NULL, visitor_name TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, cancelled_at TEXT, hold_id TEXT, created_ms INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY, event_id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, station_id TEXT NOT NULL, zone_id TEXT, payload TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS holds (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, zone_id TEXT NOT NULL, station_id TEXT NOT NULL, quantity INTEGER NOT NULL, visitor_name TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, created_ms INTEGER NOT NULL, expires_ms INTEGER NOT NULL, checked_in_at TEXT, waitlist_id TEXT, cancelled_at TEXT, cancel_reason TEXT, updated_ms INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS waitlist (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, zone_id TEXT NOT NULL, station_id TEXT NOT NULL, quantity INTEGER NOT NULL, visitor_name TEXT NOT NULL, status TEXT NOT NULL, seq INTEGER NOT NULL, created_at TEXT NOT NULL, created_ms INTEGER NOT NULL, promoted_hold_id TEXT, updated_ms INTEGER NOT NULL, UNIQUE(zone_id, seq))",
  "CREATE TABLE IF NOT EXISTS notifications (event_id TEXT PRIMARY KEY, type TEXT NOT NULL, waitlist_id TEXT NOT NULL UNIQUE, hold_id TEXT NOT NULL, zone_id TEXT NOT NULL, station_id TEXT NOT NULL, created_at TEXT NOT NULL, created_ms INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS conflicts (id TEXT PRIMARY KEY, hold_id TEXT NOT NULL, zone_id TEXT NOT NULL, station_id TEXT NOT NULL, quantity INTEGER NOT NULL, visitor_name TEXT NOT NULL, reason TEXT NOT NULL, attempted_at TEXT NOT NULL, attempted_ms INTEGER NOT NULL, staff_username TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS idempotency (key TEXT PRIMARY KEY, action TEXT NOT NULL, request_hash TEXT NOT NULL, status TEXT NOT NULL, http_status INTEGER, response_body TEXT, created_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS processed_releases (release_id TEXT PRIMARY KEY, at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_audit_station ON audit(station_id, seq)",
  "CREATE INDEX IF NOT EXISTS idx_zones_station ON zones(station_id, sort)",
  "CREATE INDEX IF NOT EXISTS idx_holds_zone_status ON holds(zone_id, status, expires_ms)",
  "CREATE INDEX IF NOT EXISTS idx_holds_station ON holds(station_id, status)",
  "CREATE INDEX IF NOT EXISTS idx_waitlist_zone ON waitlist(zone_id, status, seq)",
  "CREATE INDEX IF NOT EXISTS idx_visits_zone ON visits(zone_id, status)",
  "CREATE INDEX IF NOT EXISTS idx_notifications_station ON notifications(station_id, created_ms)",
  "CREATE INDEX IF NOT EXISTS idx_conflicts_station ON conflicts(station_id, attempted_ms)",
];

export const SCHEMA_A = SCHEMA_LEGACY;

export const SCHEMA_B = SCHEMA_LEGACY.concat([
  "CREATE TRIGGER IF NOT EXISTS trg_hold_insert AFTER INSERT ON holds WHEN NEW.status = 'active' BEGIN UPDATE zones SET remaining = remaining - NEW.quantity WHERE id = NEW.zone_id; END",
  "CREATE TRIGGER IF NOT EXISTS trg_hold_release AFTER UPDATE OF status ON holds WHEN OLD.status = 'active' AND NEW.status IN ('cancelled','expired') BEGIN UPDATE zones SET remaining = remaining + OLD.quantity WHERE id = OLD.zone_id; END",
  "CREATE TRIGGER IF NOT EXISTS trg_visit_insert AFTER INSERT ON visits WHEN NEW.status = 'active' AND NEW.hold_id IS NULL BEGIN UPDATE zones SET remaining = remaining - NEW.quantity WHERE id = NEW.zone_id; END",
  "CREATE TRIGGER IF NOT EXISTS trg_visit_release AFTER UPDATE OF status ON visits WHEN OLD.status = 'active' AND NEW.status = 'cancelled' AND OLD.hold_id IS NULL BEGIN UPDATE zones SET remaining = remaining + OLD.quantity WHERE id = OLD.zone_id; END",
]);

export function sha256hex(input) { return createHash('sha256').update(String(input), 'utf8').digest('hex'); }

export function randomToken() { return randomBytes(24).toString('hex'); }

export function hashPassword(password, salt) {
  const s = salt || randomBytes(16).toString('hex');
  return 'scrypt$' + s + '$' + scryptSync(String(password), s, 32).toString('hex');
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const derived = scryptSync(String(password), parts[1], 32);
    const expected = Buffer.from(parts[2], 'hex');
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch (err) { return false; }
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

export function requestHash(action, body) { return sha256hex(action + '|' + canonicalJson(body || {})); }

export function isoNow(ms) { return new Date(ms === undefined ? Date.now() : ms).toISOString(); }

export function randomId(prefix, bytes) { return prefix + randomBytes(bytes || 9).toString('hex'); }

const writeLocks = new WeakMap();
export function withDbLock(db, fn) {
  const tail = writeLocks.get(db) || Promise.resolve();
  const run = tail.then(fn, fn);
  writeLocks.set(db, run.then(() => undefined, () => undefined));
  return run;
}

const auditTails = new WeakMap();
export async function appendAudit(db, entry) {
  let last = auditTails.get(db);
  if (!last) {
    const row = await db.prepare('SELECT seq, hash FROM audit ORDER BY seq DESC LIMIT 1').first();
    last = { seq: row ? row.seq : 0, hash: row ? row.hash : '' };
  }
  const seq = last.seq + 1;
  const prevHash = last.hash;
  const at = entry.at || isoNow();
  const eventId = entry.eventId || randomId('evt_', 10);
  const payload = entry.payload || {};
  const hash = sha256hex(prevHash + '|' + seq + '|' + eventId + '|' + entry.type + '|' + at + '|' + canonicalJson(payload));
  await db.prepare('INSERT INTO audit (seq, event_id, type, at, actor, station_id, zone_id, payload, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(seq, eventId, entry.type, at, JSON.stringify(entry.actor), entry.stationId, entry.zoneId || null, JSON.stringify(payload), prevHash, hash).run();
  auditTails.set(db, { seq: seq, hash: hash });
  return { seq: seq, eventId: eventId, hash: hash };
}

export function errorResult(status, code, message, details) {
  const error = { code: code, message: message };
  if (details) error.details = details;
  return { status: status, body: { error: error } };
}

export function validateName(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 40) return null;
  return trimmed;
}

export function validateQuantity(value, capacity) {
  if (!Number.isInteger(value) || value < 1 || value > 6) return errorResult(400, 'VALIDATION_ERROR', '人数须为 1–6 的整数');
  if (capacity !== undefined && value > capacity) return errorResult(400, 'QUANTITY_TOO_LARGE', '人数超过分区容量');
  return null;
}

export function inScope(user, stationId) {
  return !!user && (user.role === 'dispatcher' || (user.stationIds || []).includes(stationId));
}

export async function getMetaValue(db, key, fallback) {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first();
  return row ? row.value : fallback;
}

const ttlCache = new WeakMap();
export async function getTtlSeconds(db) {
  if (ttlCache.has(db)) return ttlCache.get(db);
  const raw = await getMetaValue(db, 'holdTtlSeconds', '600');
  const n = Number(raw);
  const value = Number.isFinite(n) && n > 0 ? n : 600;
  ttlCache.set(db, value);
  return value;
}

export function stationRowsToDto(stationsRows, zonesRows) {
  const order = [];
  const byId = new Map();
  for (const s of stationsRows) {
    const dto = { id: s.id, code: s.code, name: s.name, district: s.district, zones: [] };
    byId.set(s.id, dto);
    order.push(dto);
  }
  for (const z of zonesRows) {
    const s = byId.get(z.station_id);
    if (!s) continue;
    s.zones.push({ id: z.id, code: z.code, name: z.name, kind: z.kind, accessible: !!z.accessible, capacity: z.capacity, remaining: z.remaining, status: z.status });
  }
  return order;
}

export async function loadStationsDto(db, filter) {
  const f = filter || {};
  const stations = await db.prepare('SELECT id, code, name, district FROM stations ORDER BY code ASC, sort ASC').all();
  const zones = await db.prepare('SELECT id, station_id, code, name, kind, accessible, capacity, remaining, status FROM zones ORDER BY station_id ASC, code ASC').all();
  const all = stationRowsToDto(stations.results, zones.results);
  const out = [];
  for (const s of all) {
    if (f.district && s.district !== f.district) continue;
    const zonesOut = s.zones.filter((z) => {
      if (f.status && z.status !== f.status) return false;
      if (f.accessibleOnly && !z.accessible) return false;
      if (f.stationId && s.id !== f.stationId) return false;
      return true;
    });
    if (zonesOut.length === 0) continue;
    out.push({ id: s.id, code: s.code, name: s.name, district: s.district, zones: zonesOut });
  }
  return out;
}

export async function initDatabase(db, seedFile, schema) {
  for (const sql of schema) await db.exec(sql);
  const seeded = await db.prepare("SELECT value FROM meta WHERE key = 'seeded'").first();
  if (seeded) return { seeded: false };
  const raw = JSON.parse(readFileSync(seedFile, 'utf8'));
  const config = raw.config || {};
  const holdTtl = Number(config.holdTtlSeconds || 600);
  for (const [k, v] of Object.entries({ seeded: '1', title: config.title || '檐安云枢', holdTtlSeconds: String(holdTtl), seedVersion: String(raw.version || 1) })) {
    await db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v).run();
  }
  let stationSort = 0;
  for (const s of raw.stations || []) {
    stationSort += 1;
    await db.prepare('INSERT INTO stations (id, code, name, district, sort) VALUES (?,?,?,?,?)').bind(s.id, s.code, s.name, s.district, stationSort).run();
    let zoneSort = 0;
    for (const z of s.zones || []) {
      zoneSort += 1;
      await db.prepare('INSERT INTO zones (id, station_id, code, name, kind, accessible, capacity, remaining, status, sort) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(z.id, s.id, z.code, z.name, z.kind || 'general', z.accessible ? 1 : 0, Number(z.capacity), Number(z.capacity), z.status || 'open', zoneSort).run();
    }
  }
  for (const u of raw.staff || []) {
    await db.prepare('INSERT INTO staff (username, password_hash, display_name, role, station_ids) VALUES (?,?,?,?,?)')
      .bind(u.username, u.passwordHash || hashPassword(u.password), u.displayName || u.username, u.role || 'duty', JSON.stringify(u.stationIds || [])).run();
  }
  return { seeded: true, stations: (raw.stations || []).length, staff: (raw.staff || []).length, holdTtlSeconds: holdTtl };
}
