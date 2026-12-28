import { appendAudit, errorResult, getTtlSeconds, inScope, isoNow, loadStationsDto, randomId, randomToken, requestHash, sha256hex, validateName, validateQuantity, withDbLock } from './db.mjs';

const STATION_SCOPE_EMPTY = { results: [] };

function holdDto(row, remaining) {
  return { holdId: row.id, zoneId: row.zone_id, stationId: row.station_id, quantity: row.quantity, visitorName: row.visitor_name, status: row.status, createdAt: row.created_at, expiresAt: row.expires_at, checkedInAt: row.checked_in_at || null, waitlistId: row.waitlist_id || null, remaining: remaining };
}
function waitlistDto(row, position, holdRow) {
  return { waitlistId: row.id, zoneId: row.zone_id, stationId: row.station_id, quantity: row.quantity, visitorName: row.visitor_name, status: row.status, position: position, createdAt: row.created_at, hold: holdRow ? { holdId: holdRow.id, status: holdRow.status, expiresAt: holdRow.expires_at } : null };
}
function conflictDto(row) {
  return { conflictId: row.id, holdId: row.hold_id, zoneId: row.zone_id, stationId: row.station_id, quantity: row.quantity, visitorName: row.visitor_name, reason: row.reason, attemptedAt: row.attempted_at, staffUsername: row.staff_username, resolved: !!row.resolved };
}
function notificationDto(row) {
  return { eventId: row.event_id, type: row.type, waitlistId: row.waitlist_id, holdId: row.hold_id, zoneId: row.zone_id, stationId: row.station_id, createdAt: row.created_at };
}
function idemResult(row) {
  return { status: row.http_status, body: JSON.parse(row.response_body), replay: true };
}

export class StationQuota {
  constructor(state, env) { this.state = state; this.env = env; this.cached = null; }

  async getState() {
    if (!this.cached) {
      let stored = await this.state.storage.get('quota');
      if (!stored) stored = { initialized: false, stationId: '', balances: {}, releases: {} };
      if (!stored.releases) stored.releases = {};
      this.cached = stored;
    }
    return this.cached;
  }
  async save() { if (this.cached) await this.state.storage.put('quota', this.cached); }

  async ensureStation(db, stationId) {
    const st = await this.getState();
    if (!st.initialized || st.stationId !== stationId) {
      const zones = await db.prepare("SELECT id, remaining FROM zones WHERE station_id = ?").bind(stationId).all();
      st.balances = {};
      for (const z of zones.results) st.balances[z.id] = z.remaining;
      st.stationId = stationId; st.initialized = true; st.releases = {};
    }
    return st;
  }

  async setBalance(db, st, zoneId, value) {
    st.balances[zoneId] = value;
    await db.prepare("UPDATE zones SET remaining = ? WHERE id = ?").bind(value, zoneId).run();
  }

  async sweepDue(db, st, now) {
    const iso = isoNow(now);
    const due = await db.prepare("SELECT * FROM holds WHERE station_id = ? AND status = 'active' AND expires_ms <= ? ORDER BY expires_ms ASC").bind(st.stationId, now).all();
    for (const hold of due.results) {
      const changed = await db.prepare("UPDATE holds SET status = 'expired', cancelled_at = ?, cancel_reason = 'expired', updated_ms = ? WHERE id = ? AND status = 'active'").bind(iso, now, hold.id).run();
      if (changed.meta.changes !== 1) continue;
      const bal = st.balances[hold.zone_id] || 0;
      await this.setBalance(db, st, hold.zone_id, bal + hold.quantity);
      await appendAudit(db, { at: iso, type: 'hold.expired', actor: { kind: 'system', name: 'scheduler' }, stationId: hold.station_id, zoneId: hold.zone_id, payload: { holdId: hold.id, zoneId: hold.zone_id, quantity: hold.quantity } });
      if (hold.waitlist_id) {
        const wl = await db.prepare("SELECT * FROM waitlist WHERE id = ?").bind(hold.waitlist_id).first();
        if (wl && wl.status === 'promoted' && wl.promoted_hold_id === hold.id) {
          await db.prepare("UPDATE waitlist SET status = 'expired', updated_ms = ? WHERE id = ? AND status = 'promoted'").bind(now, wl.id).run();
          await appendAudit(db, { at: iso, type: 'waitlist.expired', actor: { kind: 'system', name: 'scheduler' }, stationId: hold.station_id, zoneId: hold.zone_id, payload: { waitlistId: wl.id, holdId: hold.id, zoneId: hold.zone_id, reason: 'expired' } });
        }
      }
      await this.env.QUEUE.send({ type: 'slot.released', stationId: hold.station_id, zoneId: hold.zone_id, releaseId: 'hold.expired:' + hold.id, at: iso });
    }
    return due.results.length;
  }

  async idem(db, key, action, hash, compute) {
    const existing = await db.prepare("SELECT * FROM idempotency WHERE key = ?").bind(key).first();
    if (existing) {
      if (existing.action !== action || existing.request_hash !== hash) return errorResult(409, 'IDEMPOTENCY_CONFLICT', '同一幂等键被用于不同请求');
      if (existing.status === 'done') return idemResult(existing);
      return errorResult(409, 'IDEMPOTENCY_IN_PROGRESS', '同一幂等键的请求正在处理');
    }
    const result = await compute();
    const now = Date.now();
    await db.prepare("INSERT INTO idempotency (key, action, request_hash, status, http_status, response_body, created_ms, updated_ms) VALUES (?,?,?,?,?,?,?,?)").bind(key, action, hash, 'done', result.status, JSON.stringify(result.body), now, now).run();
    return result;
  }

  async fetch(request) {
    const cmd = await request.json();
    const db = this.env.DB;
    const result = await withDbLock(db, () => this.dispatch(cmd, db));
    return Response.json(result);
  }

  async dispatch(cmd, db) {
    const st = await this.ensureStation(db, cmd.stationId);
    const now = cmd.now || Date.now();
    const iso = isoNow(now);
    if (cmd.cmd === 'sweep') {
      const expiredCount = await this.sweepDue(db, st, now);
      if (expiredCount > 0) await this.save();
      return { ok: true };
    }
    if (cmd.cmd === 'promote') return this.promote(cmd, db, st, now, iso);
    if (cmd.cmd === 'createHold') {
      const out = await this.idem(db, cmd.idemKey, 'createHold', cmd.requestHash, async () => {
        await this.sweepDue(db, st, now);
        const body = cmd.body || {};
        const zoneId = typeof body.zoneId === 'string' ? body.zoneId : '';
        const visitorName = validateName(body.visitorName);
        if (!visitorName) return errorResult(400, 'VALIDATION_ERROR', '访客称呼须为 1–40 个字符');
        const zone = await db.prepare("SELECT * FROM zones WHERE id = ?").bind(zoneId).first();
        if (!zone) return errorResult(404, 'ZONE_NOT_FOUND', '分区不存在');
        if (zone.status !== 'open') return errorResult(409, 'ZONE_CLOSED', '分区已关闭');
        const qtyErr = validateQuantity(body.quantity, zone.capacity);
        if (qtyErr) return qtyErr;
        const ttl = await getTtlSeconds(db);
        const balance = st.balances[zone.id] || 0;
        if (balance >= body.quantity) {
          const holdId = randomId('h_', 12);
          const token = randomToken();
          const expiresMs = now + ttl * 1000;
          await this.setBalance(db, st, zone.id, balance - body.quantity);
          await db.prepare("INSERT INTO holds (id, token_hash, zone_id, station_id, quantity, visitor_name, status, created_at, expires_at, created_ms, expires_ms, updated_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(holdId, sha256hex(token), zone.id, zone.station_id, body.quantity, visitorName, 'active', iso, isoNow(expiresMs), now, expiresMs, now).run();
          await appendAudit(db, { at: iso, type: 'hold.created', actor: { kind: 'visitor', name: visitorName }, stationId: zone.station_id, zoneId: zone.id, payload: { holdId: holdId, zoneId: zone.id, quantity: body.quantity, expiresAt: isoNow(expiresMs), visitorName: visitorName } });
          return { status: 201, body: { kind: 'hold', holdId: holdId, token: token, zoneId: zone.id, stationId: zone.station_id, quantity: body.quantity, visitorName: visitorName, status: 'active', createdAt: iso, expiresAt: isoNow(expiresMs), remaining: balance - body.quantity } };
        }
        const next = await db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM waitlist WHERE zone_id = ?").bind(zone.id).first();
        const seq = next.seq;
        const waitlistId = randomId('w_', 12);
        const token = randomToken();
        await db.prepare("INSERT INTO waitlist (id, token_hash, zone_id, station_id, quantity, visitor_name, status, seq, created_at, created_ms, updated_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(waitlistId, sha256hex(token), zone.id, zone.station_id, body.quantity, visitorName, 'waiting', seq, iso, now, now).run();
        const waiting = await db.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE zone_id = ? AND status = 'waiting'").bind(zone.id).first();
        await appendAudit(db, { at: iso, type: 'waitlist.joined', actor: { kind: 'visitor', name: visitorName }, stationId: zone.station_id, zoneId: zone.id, payload: { waitlistId: waitlistId, zoneId: zone.id, quantity: body.quantity, seq: seq, visitorName: visitorName } });
        return { status: 201, body: { kind: 'waitlist', waitlistId: waitlistId, token: token, zoneId: zone.id, stationId: zone.station_id, quantity: body.quantity, visitorName: visitorName, status: 'waiting', position: waiting.n, createdAt: iso, remaining: balance } };
      });
      await this.save();
      return out;
    }
    if (cmd.cmd === 'cancelHold') {
      const out = await this.idem(db, cmd.idemKey, 'cancelHold', cmd.requestHash, async () => {
        await this.sweepDue(db, st, now);
        const hold = await db.prepare("SELECT * FROM holds WHERE id = ?").bind(cmd.holdId).first();
        if (!hold) return errorResult(404, 'HOLD_NOT_FOUND', '预留不存在');
        const body = cmd.body || {};
        const user = cmd.user || null;
        let allowed = !!(user && inScope(user, hold.station_id));
        if (!allowed && typeof body.token === 'string' && body.token) allowed = sha256hex(body.token) === hold.token_hash;
        if (!allowed) return errorResult(403, 'FORBIDDEN', '无权取消该预留');
        if (hold.status === 'expired') return errorResult(409, 'HOLD_EXPIRED', '预留已到期');
        if (hold.status !== 'active') return errorResult(409, 'HOLD_NOT_ACTIVE', '预留已结束');
        const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'cancelled';
        const changed = await db.prepare("UPDATE holds SET status = 'cancelled', cancelled_at = ?, cancel_reason = ?, updated_ms = ? WHERE id = ? AND status = 'active'").bind(iso, reason, now, hold.id).run();
        if (changed.meta.changes !== 1) return errorResult(409, 'HOLD_NOT_ACTIVE', '预留已结束');
        const newBalance = (st.balances[hold.zone_id] || 0) + hold.quantity;
        await this.setBalance(db, st, hold.zone_id, newBalance);
        await appendAudit(db, { at: iso, type: 'hold.cancelled', actor: user ? { kind: 'staff', name: user.username } : { kind: 'visitor', name: hold.visitor_name }, stationId: hold.station_id, zoneId: hold.zone_id, payload: { holdId: hold.id, zoneId: hold.zone_id, quantity: hold.quantity, reason: reason } });
        if (hold.waitlist_id) {
          const wl = await db.prepare("SELECT * FROM waitlist WHERE id = ?").bind(hold.waitlist_id).first();
          if (wl && wl.status === 'promoted' && wl.promoted_hold_id === hold.id) {
            await db.prepare("UPDATE waitlist SET status = 'expired', updated_ms = ? WHERE id = ? AND status = 'promoted'").bind(now, wl.id).run();
            await appendAudit(db, { at: iso, type: 'waitlist.expired', actor: { kind: 'system', name: 'scheduler' }, stationId: hold.station_id, zoneId: hold.zone_id, payload: { waitlistId: wl.id, holdId: hold.id, zoneId: hold.zone_id, reason: 'cancelled' } });
          }
        }
        await this.env.QUEUE.send({ type: 'slot.released', stationId: hold.station_id, zoneId: hold.zone_id, releaseId: 'hold.cancelled:' + hold.id, at: iso });
        return { status: 200, body: { holdId: hold.id, status: 'cancelled', cancelledAt: iso, remaining: newBalance } };
      });
      await this.save();
      return out;
    }
    if (cmd.cmd === 'createWalkin') {
      const out = await this.idem(db, cmd.idemKey, 'createWalkin', cmd.requestHash, async () => {
        await this.sweepDue(db, st, now);
        const body = cmd.body || {};
        const user = cmd.user;
        const zone = await db.prepare("SELECT * FROM zones WHERE id = ?").bind(body.zoneId).first();
        if (!zone) return errorResult(404, 'ZONE_NOT_FOUND', '分区不存在');
        if (!inScope(user, zone.station_id)) return errorResult(403, 'FORBIDDEN', '无权操作该驿站');
        if (zone.status !== 'open') return errorResult(409, 'ZONE_CLOSED', '分区已关闭');
        const qtyErr = validateQuantity(body.quantity, zone.capacity);
        if (qtyErr) return qtyErr;
        const balance = st.balances[zone.id] || 0;
        if (balance < body.quantity) return errorResult(409, 'INSUFFICIENT_CAPACITY', '余量不足');
        const visitId = randomId('v_', 12);
        const visitorName = validateName(body.visitorName);
        await this.setBalance(db, st, zone.id, balance - body.quantity);
        await db.prepare("INSERT INTO visits (id, kind, zone_id, station_id, quantity, visitor_name, status, created_at, hold_id, created_ms) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(visitId, 'walkin', zone.id, zone.station_id, body.quantity, visitorName, 'active', iso, null, now).run();
        await appendAudit(db, { at: iso, type: 'walkin.created', actor: { kind: 'staff', name: user.username }, stationId: zone.station_id, zoneId: zone.id, payload: { visitId: visitId, zoneId: zone.id, quantity: body.quantity, visitorName: visitorName } });
        return { status: 201, body: { visitId: visitId, kind: 'walkin', zoneId: zone.id, stationId: zone.station_id, quantity: body.quantity, visitorName: visitorName, status: 'active', createdAt: iso, remaining: balance - body.quantity } };
      });
      await this.save();
      return out;
    }
    if (cmd.cmd === 'cancelVisit') {
      const out = await this.idem(db, cmd.idemKey, 'cancelVisit', cmd.requestHash, async () => {
        await this.sweepDue(db, st, now);
        const user = cmd.user;
        const visit = await db.prepare("SELECT * FROM visits WHERE id = ?").bind(cmd.visitId).first();
        if (!visit) return errorResult(404, 'VISIT_NOT_FOUND', '到店记录不存在');
        if (!inScope(user, visit.station_id)) return errorResult(403, 'FORBIDDEN', '无权操作该驿站');
        if (visit.kind !== 'walkin' || visit.status !== 'active') return errorResult(409, 'VISIT_NOT_ACTIVE', '该记录不可撤销');
        const changed = await db.prepare("UPDATE visits SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'active'").bind(iso, visit.id).run();
        if (changed.meta.changes !== 1) return errorResult(409, 'VISIT_NOT_ACTIVE', '该记录不可撤销');
        const newBalance = (st.balances[visit.zone_id] || 0) + visit.quantity;
        await this.setBalance(db, st, visit.zone_id, newBalance);
        const payload = { visitId: visit.id, zoneId: visit.zone_id, quantity: visit.quantity };
        if (typeof (cmd.body || {}).reason === 'string' && cmd.body.reason.trim()) payload.reason = cmd.body.reason.trim();
        await appendAudit(db, { at: iso, type: 'visit.cancelled', actor: { kind: 'staff', name: user.username }, stationId: visit.station_id, zoneId: visit.zone_id, payload: payload });
        await this.env.QUEUE.send({ type: 'slot.released', stationId: visit.station_id, zoneId: visit.zone_id, releaseId: 'visit.cancelled:' + visit.id, at: iso });
        return { status: 200, body: { visitId: visit.id, status: 'cancelled', cancelledAt: iso, remaining: newBalance } };
      });
      await this.save();
      return out;
    }
    if (cmd.cmd === 'checkin') {
      const out = await this.idem(db, cmd.idemKey, 'checkin', cmd.requestHash, async () => {
        await this.sweepDue(db, st, now);
        const user = cmd.user;
        const hold = await db.prepare("SELECT * FROM holds WHERE id = ?").bind(cmd.holdId).first();
        if (!hold) return errorResult(404, 'HOLD_NOT_FOUND', '预留不存在');
        if (!inScope(user, hold.station_id)) return errorResult(403, 'FORBIDDEN', '无权操作该驿站');
        if (hold.status === 'cancelled' || hold.status === 'expired') {
          const code = hold.status === 'cancelled' ? 'HOLD_CANCELLED' : 'HOLD_EXPIRED';
          const conflictId = randomId('cf_', 12);
          await db.prepare("INSERT INTO conflicts (id, hold_id, zone_id, station_id, quantity, visitor_name, reason, attempted_at, attempted_ms, staff_username) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(conflictId, hold.id, hold.zone_id, hold.station_id, hold.quantity, hold.visitor_name, code, iso, now, user.username).run();
          await appendAudit(db, { at: iso, type: 'checkin.conflict', actor: { kind: 'staff', name: user.username }, stationId: hold.station_id, zoneId: hold.zone_id, payload: { conflictId: conflictId, holdId: hold.id, zoneId: hold.zone_id, quantity: hold.quantity, reason: code } });
          return errorResult(409, code, hold.status === 'cancelled' ? '该预约已取消，需人工复核' : '该预约已到期，需人工复核', { conflictId: conflictId });
        }
        if (hold.status === 'checked_in') return errorResult(409, 'HOLD_ALREADY_CHECKED_IN', '该预约已核验入场');
        const changed = await db.prepare("UPDATE holds SET status = 'checked_in', checked_in_at = ?, updated_ms = ? WHERE id = ? AND status = 'active'").bind(iso, now, hold.id).run();
        if (changed.meta.changes !== 1) return errorResult(409, 'HOLD_NOT_ACTIVE', '预留状态已变化');
        const visitId = randomId('v_', 12);
        await db.prepare("INSERT INTO visits (id, kind, zone_id, station_id, quantity, visitor_name, status, created_at, hold_id, created_ms) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(visitId, 'reservation', hold.zone_id, hold.station_id, hold.quantity, hold.visitor_name, 'active', iso, hold.id, now).run();
        await appendAudit(db, { at: iso, type: 'checkin.created', actor: { kind: 'staff', name: user.username }, stationId: hold.station_id, zoneId: hold.zone_id, payload: { visitId: visitId, holdId: hold.id, zoneId: hold.zone_id, quantity: hold.quantity, visitorName: hold.visitor_name } });
        if (hold.waitlist_id) {
          const wl = await db.prepare("SELECT * FROM waitlist WHERE id = ?").bind(hold.waitlist_id).first();
          if (wl && wl.status === 'promoted') {
            await db.prepare("UPDATE waitlist SET status = 'fulfilled', updated_ms = ? WHERE id = ? AND status = 'promoted'").bind(now, wl.id).run();
            await appendAudit(db, { at: iso, type: 'waitlist.fulfilled', actor: { kind: 'staff', name: user.username }, stationId: hold.station_id, zoneId: hold.zone_id, payload: { waitlistId: wl.id, holdId: hold.id, visitId: visitId, zoneId: hold.zone_id } });
          }
        }
        return { status: 201, body: { visitId: visitId, holdId: hold.id, zoneId: hold.zone_id, stationId: hold.station_id, quantity: hold.quantity, visitorName: hold.visitor_name, status: 'checked_in', checkedInAt: iso, remaining: st.balances[hold.zone_id] || 0 } };
      });
      await this.save();
      return out;
    }
    return errorResult(400, 'VALIDATION_ERROR', '未知内部命令');
  }

  async promote(cmd, db, st, now, iso) {
    if (st.releases[cmd.releaseId]) return { promoted: 0, duplicate: true };
    st.releases[cmd.releaseId] = true;
    const releaseKeys = Object.keys(st.releases);
    if (releaseKeys.length > 2000) { for (const k of releaseKeys.slice(0, releaseKeys.length - 2000)) delete st.releases[k]; }
    let promoted = 0;
    const ttl = await getTtlSeconds(db);
    for (let guard = 0; guard < 100; guard += 1) {
      const next = await db.prepare("SELECT * FROM waitlist WHERE zone_id = ? AND status = 'waiting' ORDER BY seq ASC LIMIT 1").bind(cmd.zoneId).first();
      if (!next) break;
      const balance = st.balances[cmd.zoneId] || 0;
      if (next.quantity > balance) break;
      const holdId = randomId('h_', 12);
      const token = randomToken();
      const expiresMs = now + ttl * 1000;
      await this.setBalance(db, st, cmd.zoneId, balance - next.quantity);
      await db.prepare("INSERT INTO holds (id, token_hash, zone_id, station_id, quantity, visitor_name, status, created_at, expires_at, created_ms, expires_ms, waitlist_id, updated_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(holdId, sha256hex(token), next.zone_id, next.station_id, next.quantity, next.visitor_name, 'active', iso, isoNow(expiresMs), now, expiresMs, next.id, now).run();
      const upd = await db.prepare("UPDATE waitlist SET status = 'promoted', promoted_hold_id = ?, updated_ms = ? WHERE id = ? AND status = 'waiting'").bind(holdId, now, next.id).run();
      if (upd.meta.changes !== 1) { await this.setBalance(db, st, cmd.zoneId, balance); await db.prepare("DELETE FROM holds WHERE id = ?").bind(holdId).run(); break; }
      await appendAudit(db, { at: iso, type: 'hold.created', actor: { kind: 'queue', name: 'promoter' }, stationId: next.station_id, zoneId: next.zone_id, payload: { holdId: holdId, zoneId: next.zone_id, quantity: next.quantity, expiresAt: isoNow(expiresMs), visitorName: next.visitor_name, waitlistId: next.id } });
      await appendAudit(db, { at: iso, type: 'waitlist.promoted', actor: { kind: 'queue', name: 'promoter' }, stationId: next.station_id, zoneId: next.zone_id, payload: { waitlistId: next.id, holdId: holdId, zoneId: next.zone_id, quantity: next.quantity, seq: next.seq, expiresAt: isoNow(expiresMs) } });
      await this.env.QUEUE.send({ type: 'notify', eventId: 'notif:' + next.id, waitlistId: next.id, holdId: holdId, zoneId: next.zone_id, stationId: next.station_id, createdAt: iso });
      promoted += 1;
    }
    if (promoted > 0) await this.save();
    return { promoted: promoted, duplicate: false };
  }
}

function scopeStationIds(user, stationId) {
  if (stationId && !inScope(user, stationId)) return null;
  if (user.role === 'dispatcher') return stationId ? [stationId] : null;
  const ids = stationId ? [stationId] : (user.stationIds || []);
  return ids;
}

export function createStore(env) {
  const db = env.DB;
  async function callDo(stationId, cmd) {
    const stub = env.STATIONS.get(env.STATIONS.idFromName(stationId));
    const res = await stub.fetch('https://do.internal/cmd', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cmd) });
    return res.json();
  }
  async function sweepAll() {
    const now = Date.now();
    const due = await db.prepare("SELECT DISTINCT station_id FROM holds WHERE status = 'active' AND expires_ms <= ?").bind(now).all();
    for (const row of due.results) await callDo(row.station_id, { cmd: 'sweep', stationId: row.station_id, now: now });
  }
  async function sweepStationIfDue(stationId) {
    const now = Date.now();
    const due = await db.prepare("SELECT id FROM holds WHERE station_id = ? AND status = 'active' AND expires_ms <= ? LIMIT 1").bind(stationId, now).first();
    if (due) await callDo(stationId, { cmd: 'sweep', stationId: stationId, now: now });
  }
  async function idemLocal(key, action, hash, compute) {
    return withDbLock(db, async () => {
      const existing = await db.prepare('SELECT * FROM idempotency WHERE key = ?').bind(key).first();
      if (existing) {
        if (existing.action !== action || existing.request_hash !== hash) return errorResult(409, 'IDEMPOTENCY_CONFLICT', '同一幂等键被用于不同请求');
        if (existing.status === 'done') return idemResult(existing);
        return errorResult(409, 'IDEMPOTENCY_IN_PROGRESS', '同一幂等键的请求正在处理');
      }
      const result = await compute();
      const now = Date.now();
      await db.prepare('INSERT INTO idempotency (key, action, request_hash, status, http_status, response_body, created_ms, updated_ms) VALUES (?,?,?,?,?,?,?,?)').bind(key, action, hash, 'done', result.status, JSON.stringify(result.body), now, now).run();
      return result;
    });
  }
  return {
    async listStations(filter) { await sweepAll(); return loadStationsDto(db, filter); },
    async createHold(key, body) {
      const action = 'createHold'; const hash = requestHash(action, body);
      const zoneId = typeof body.zoneId === 'string' ? body.zoneId : '';
      const name = validateName(body.visitorName);
      const zone = await db.prepare('SELECT * FROM zones WHERE id = ?').bind(zoneId).first();
      if (!zone) return idemLocal(key, action, hash, async () => errorResult(404, 'ZONE_NOT_FOUND', '分区不存在'));
      if (!name) return idemLocal(key, action, hash, async () => errorResult(400, 'VALIDATION_ERROR', '访客称呼须为 1–40 个字符'));
      const qtyErr = validateQuantity(body.quantity, zone.capacity);
      if (qtyErr) return idemLocal(key, action, hash, async () => qtyErr);
      if (zone.status !== 'open') return idemLocal(key, action, hash, async () => errorResult(409, 'ZONE_CLOSED', '分区已关闭'));
      return callDo(zone.station_id, { cmd: action, stationId: zone.station_id, idemKey: key, requestHash: hash, body: body, now: Date.now() });
    },
    async cancelHold(holdId, key, body, user) {
      const action = 'cancelHold'; const hash = requestHash(action, body);
      const hold = await db.prepare('SELECT * FROM holds WHERE id = ?').bind(holdId).first();
      if (!hold) return idemLocal(key, action, hash, async () => errorResult(404, 'HOLD_NOT_FOUND', '预留不存在'));
      return callDo(hold.station_id, { cmd: action, stationId: hold.station_id, idemKey: key, requestHash: hash, holdId: holdId, body: body, user: user, now: Date.now() });
    },
    async getHold(holdId, req) {
      let hold = await db.prepare('SELECT * FROM holds WHERE id = ?').bind(holdId).first();
      if (!hold) return errorResult(404, 'HOLD_NOT_FOUND', '预留不存在');
      await sweepStationIfDue(hold.station_id);
      hold = await db.prepare('SELECT * FROM holds WHERE id = ?').bind(holdId).first();
      if (!hold) return errorResult(404, 'HOLD_NOT_FOUND', '预留不存在');
      let allowed = !!req.token && sha256hex(req.token) === hold.token_hash;
      if (!allowed && req.user) allowed = inScope(req.user, hold.station_id);
      if (!allowed) return errorResult(403, 'FORBIDDEN', '无权查看该预留');
      const zone = await db.prepare('SELECT remaining FROM zones WHERE id = ?').bind(hold.zone_id).first();
      return { status: 200, body: holdDto(hold, zone ? zone.remaining : 0) };
    },
    async getWaitlist(waitlistId, req) {
      let wl = await db.prepare('SELECT * FROM waitlist WHERE id = ?').bind(waitlistId).first();
      if (!wl) return errorResult(404, 'WAITLIST_NOT_FOUND', '候补不存在');
      await sweepStationIfDue(wl.station_id);
      wl = await db.prepare('SELECT * FROM waitlist WHERE id = ?').bind(waitlistId).first();
      let allowed = !!req.token && sha256hex(req.token) === wl.token_hash;
      if (!allowed && req.user) allowed = inScope(req.user, wl.station_id);
      if (!allowed) return errorResult(403, 'FORBIDDEN', '无权查看该候补');
      let position = null;
      if (wl.status === 'waiting') { const row = await db.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE zone_id = ? AND status = 'waiting' AND seq <= ?").bind(wl.zone_id, wl.seq).first(); position = row.n; }
      const holdRow = wl.promoted_hold_id ? await db.prepare('SELECT * FROM holds WHERE id = ?').bind(wl.promoted_hold_id).first() : null;
      return { status: 200, body: waitlistDto(wl, position, holdRow) };
    },
    async board(user, stationId) {
      const ids = scopeStationIds(user, stationId);
      if (ids === null && stationId) return errorResult(403, 'FORBIDDEN', '无权查看该驿站');
      await sweepAll();
      const stations = (await loadStationsDto(db, {})).filter((s) => ids === null || ids.includes(s.id));
      const inClause = (list, column) => list === null ? '' : (' WHERE ' + column + ' IN (' + list.map(() => '?').join(',') + ')');
      const bindList = (list, base) => list === null ? base : base.concat(list);
      const holdRows = ids === null ? await db.prepare("SELECT * FROM holds WHERE status = 'active' ORDER BY expires_ms ASC").all() : await db.prepare("SELECT * FROM holds WHERE station_id IN (" + ids.map(() => '?').join(',') + ") AND status = 'active' ORDER BY expires_ms ASC").bind(...ids).all();
      const wlRows = ids === null ? await db.prepare("SELECT * FROM waitlist WHERE status IN ('waiting','promoted') ORDER BY zone_id ASC, seq ASC").all() : await db.prepare("SELECT * FROM waitlist WHERE station_id IN (" + ids.map(() => '?').join(',') + ") AND status IN ('waiting','promoted') ORDER BY zone_id ASC, seq ASC").bind(...ids).all();
      const visitRows = ids === null ? await db.prepare("SELECT * FROM visits WHERE status = 'active' ORDER BY created_ms ASC").all() : await db.prepare("SELECT * FROM visits WHERE station_id IN (" + ids.map(() => '?').join(',') + ") AND status = 'active' ORDER BY created_ms ASC").bind(...ids).all();
      const conflictRows = ids === null ? await db.prepare('SELECT * FROM conflicts ORDER BY attempted_ms DESC LIMIT 50').all() : await db.prepare('SELECT * FROM conflicts WHERE station_id IN (' + ids.map(() => '?').join(',') + ') ORDER BY attempted_ms DESC LIMIT 50').bind(...ids).all();
      const notifRows = ids === null ? await db.prepare('SELECT * FROM notifications ORDER BY created_ms DESC LIMIT 100').all() : await db.prepare('SELECT * FROM notifications WHERE station_id IN (' + ids.map(() => '?').join(',') + ') ORDER BY created_ms DESC LIMIT 100').bind(...ids).all();
      return { status: 200, body: { serverTime: isoNow(), stations: stations, activeHolds: holdRows.results.map((r) => ({ holdId: r.id, zoneId: r.zone_id, stationId: r.station_id, visitorName: r.visitor_name, quantity: r.quantity, status: r.status, createdAt: r.created_at, expiresAt: r.expires_at, waitlistId: r.waitlist_id || null })), waitlist: wlRows.results.map((r) => ({ waitlistId: r.id, zoneId: r.zone_id, stationId: r.station_id, visitorName: r.visitor_name, quantity: r.quantity, seq: r.seq, status: r.status, createdAt: r.created_at, promotedHoldId: r.promoted_hold_id || null })), activeVisits: visitRows.results.map((r) => ({ visitId: r.id, zoneId: r.zone_id, stationId: r.station_id, visitorName: r.visitor_name, quantity: r.quantity, kind: r.kind, createdAt: r.created_at, holdId: r.hold_id || null })), conflicts: conflictRows.results.map(conflictDto), notifications: notifRows.results.map(notificationDto)  } };
    },
    async createWalkin(key, body, user) {
      const action = 'createWalkin'; const hash = requestHash(action, body);
      const zoneId = typeof body.zoneId === 'string' ? body.zoneId : '';
      const zone = await db.prepare('SELECT * FROM zones WHERE id = ?').bind(zoneId).first();
      const name = validateName(body.visitorName);
      if (!zone) return idemLocal(key, action, hash, async () => errorResult(404, 'ZONE_NOT_FOUND', '分区不存在'));
      if (!name) return idemLocal(key, action, hash, async () => errorResult(400, 'VALIDATION_ERROR', '访客称呼须为 1–40 个字符'));
      const qtyErr = validateQuantity(body.quantity, zone.capacity);
      if (qtyErr) return idemLocal(key, action, hash, async () => qtyErr);
      if (!inScope(user, zone.station_id)) return idemLocal(key, action, hash, async () => errorResult(403, 'FORBIDDEN', '无权操作该驿站'));
      if (zone.status !== 'open') return idemLocal(key, action, hash, async () => errorResult(409, 'ZONE_CLOSED', '分区已关闭'));
      return callDo(zone.station_id, { cmd: action, stationId: zone.station_id, idemKey: key, requestHash: hash, body: body, user: user, now: Date.now() });
    },
    async cancelVisit(visitId, key, body, user) {
      const action = 'cancelVisit'; const hash = requestHash(action, body);
      const visit = await db.prepare('SELECT * FROM visits WHERE id = ?').bind(visitId).first();
      if (!visit) return idemLocal(key, action, hash, async () => errorResult(404, 'VISIT_NOT_FOUND', '到店记录不存在'));
      return callDo(visit.station_id, { cmd: action, stationId: visit.station_id, idemKey: key, requestHash: hash, visitId: visitId, body: body, user: user, now: Date.now() });
    },
    async checkin(key, body, user) {
      const action = 'checkin'; const hash = requestHash(action, body);
      const holdId = typeof body.holdId === 'string' ? body.holdId : '';
      const hold = await db.prepare('SELECT * FROM holds WHERE id = ?').bind(holdId).first();
      if (!hold) return idemLocal(key, action, hash, async () => errorResult(404, 'HOLD_NOT_FOUND', '预留不存在'));
      return callDo(hold.station_id, { cmd: action, stationId: hold.station_id, idemKey: key, requestHash: hash, holdId: holdId, user: user, now: Date.now() });
    },
    async listAudit(user, query) {
      const ids = scopeStationIds(user, query.stationId);
      if (ids === null && query.stationId) return errorResult(403, 'FORBIDDEN', '无权查看该驿站');
      let limit = Number(query.limit || 200); if (!Number.isFinite(limit) || limit <= 0) limit = 200; if (limit > 1000) limit = 1000;
      const after = Number.isFinite(Number(query.afterSeq)) ? Math.max(0, Number(query.afterSeq)) : 0;
      let rows;
      if (ids === null) rows = await db.prepare('SELECT * FROM audit WHERE seq > ? ORDER BY seq ASC LIMIT ?').bind(after, limit).all();
      else if (ids.length === 0) rows = { results: [] };
      else rows = await db.prepare('SELECT * FROM audit WHERE station_id IN (' + ids.map(() => '?').join(',') + ') AND seq > ? ORDER BY seq ASC LIMIT ?').bind(...ids, after, limit).all();
      return { status: 200, body: { entries: rows.results.map((r) => ({ seq: r.seq, eventId: r.event_id, type: r.type, at: r.at, actor: JSON.parse(r.actor), stationId: r.station_id, zoneId: r.zone_id, payload: JSON.parse(r.payload), prevHash: r.prev_hash, hash: r.hash })), serverTime: isoNow() } };
    },
    async listConflicts(user, query) {
      const ids = scopeStationIds(user, query.stationId);
      if (ids === null && query.stationId) return errorResult(403, 'FORBIDDEN', '无权查看该驿站');
      const rows = ids === null ? await db.prepare('SELECT * FROM conflicts ORDER BY attempted_ms DESC LIMIT 50').all() : (ids.length === 0 ? { results: [] } : await db.prepare('SELECT * FROM conflicts WHERE station_id IN (' + ids.map(() => '?').join(',') + ') ORDER BY attempted_ms DESC LIMIT 50').bind(...ids).all());
      return { status: 200, body: { conflicts: rows.results.map(conflictDto) } };
    },
    async listNotifications(user, query) {
      const ids = scopeStationIds(user, query.stationId);
      if (ids === null && query.stationId) return errorResult(403, 'FORBIDDEN', '无权查看该驿站');
      let rows;
      if (ids === null && !query.zoneId) rows = await db.prepare('SELECT * FROM notifications ORDER BY created_ms DESC LIMIT 100').all();
      else if (ids === null) rows = await db.prepare('SELECT * FROM notifications WHERE zone_id = ? ORDER BY created_ms DESC LIMIT 100').bind(query.zoneId).all();
      else if (ids.length === 0) rows = { results: [] };
      else if (query.zoneId) rows = await db.prepare('SELECT * FROM notifications WHERE station_id IN (' + ids.map(() => '?').join(',') + ') AND zone_id = ? ORDER BY created_ms DESC LIMIT 100').bind(...ids, query.zoneId).all();
      else rows = await db.prepare('SELECT * FROM notifications WHERE station_id IN (' + ids.map(() => '?').join(',') + ') ORDER BY created_ms DESC LIMIT 100').bind(...ids).all();
      return { status: 200, body: { notifications: rows.results.map(notificationDto) } };
    },
    async sweepAll() { await sweepAll(); },
    async handleQueue(batch) {
      for (const message of batch.messages) {
        try {
          const body = message.body || {};
          if (body.type === 'slot.released') {
            await callDo(body.stationId, { cmd: 'promote', stationId: body.stationId, zoneId: body.zoneId, releaseId: body.releaseId, now: Date.now() });
          } else if (body.type === 'notify') {
            await withDbLock(db, async () => {
              await db.prepare('INSERT OR IGNORE INTO notifications (event_id, type, waitlist_id, hold_id, zone_id, station_id, created_at, created_ms) VALUES (?,?,?,?,?,?,?,?)').bind(body.eventId, 'waitlist.promoted', body.waitlistId, body.holdId, body.zoneId, body.stationId, body.createdAt || isoNow(), Date.now()).run();
            });
          }
          message.ack();
        } catch (err) { message.retry(); }
      }
    },
  };
}
