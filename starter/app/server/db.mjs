import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS stations (id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL, district TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS zones (id TEXT PRIMARY KEY, station_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, accessible INTEGER NOT NULL DEFAULT 0, capacity INTEGER NOT NULL, remaining INTEGER NOT NULL, status TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS staff (username TEXT PRIMARY KEY, password_hash TEXT NOT NULL, display_name TEXT NOT NULL, role TEXT NOT NULL, station_ids TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS visits (id TEXT PRIMARY KEY, kind TEXT NOT NULL, zone_id TEXT NOT NULL, station_id TEXT NOT NULL, quantity INTEGER NOT NULL, visitor_name TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, cancelled_at TEXT, hold_id TEXT, created_ms INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY, event_id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, station_id TEXT NOT NULL, zone_id TEXT, payload TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_audit_station ON audit(station_id, seq)",
  "CREATE INDEX IF NOT EXISTS idx_zones_station ON zones(station_id, sort)",
];

export function sha256hex(input) {
  return createHash('sha256').update(String(input), 'utf8').digest('hex');
}

export function hashPassword(password, salt) {
  const s = salt || randomBytes(16).toString('hex');
  const hash = scryptSync(String(password), s, 32).toString('hex');
  return 'scrypt$' + s + '$' + hash;
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const derived = scryptSync(String(password), parts[1], 32);
    const expected = Buffer.from(parts[2], 'hex');
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch (err) {
    return false;
  }
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

const writeLocks = new WeakMap();

export function withDbLock(db, fn) {
  const tail = writeLocks.get(db) || Promise.resolve();
  const run = tail.then(fn, fn);
  writeLocks.set(db, run.then(() => undefined, () => undefined));
  return run;
}

export function isoNow(ms) {
  return new Date(ms === undefined ? Date.now() : ms).toISOString();
}

export function randomId(prefix, bytes) {
  return prefix + randomBytes(bytes || 9).toString('hex');
}

export async function appendAudit(db, entry) {
  const last = await db.prepare('SELECT seq, hash FROM audit ORDER BY seq DESC LIMIT 1').first();
  const seq = (last ? last.seq : 0) + 1;
  const prevHash = last ? last.hash : '';
  const at = entry.at || isoNow();
  const eventId = entry.eventId || randomId('evt_', 10);
  const payload = entry.payload || {};
  const hash = sha256hex(prevHash + '|' + seq + '|' + eventId + '|' + entry.type + '|' + at + '|' + canonicalJson(payload));
  await db.prepare('INSERT INTO audit (seq, event_id, type, at, actor, station_id, zone_id, payload, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(seq, eventId, entry.type, at, JSON.stringify(entry.actor), entry.stationId, entry.zoneId || null, JSON.stringify(payload), prevHash, hash).run();
  return { seq, eventId, hash };
}

export async function initDatabase(db, seedFile) {
  for (const sql of SCHEMA) await db.exec(sql);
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
