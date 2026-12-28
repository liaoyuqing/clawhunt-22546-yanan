import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { SCHEMA_A, SCHEMA_B, initDatabase } from './db.mjs';

function normalize(params) {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

class D1Statement {
  constructor(db, sql, params) { this.db = db; this.sql = sql; this.params = params || []; }
  bind(...params) { return new D1Statement(this.db, this.sql, params); }
  async first(col) {
    const row = this.db.raw.prepare(this.sql).get(...normalize(this.params));
    if (!row) return null;
    return col ? (row[col] === undefined ? null : row[col]) : row;
  }
  async all() {
    const rows = this.db.raw.prepare(this.sql).all(...normalize(this.params));
    return { results: rows, success: true, meta: {} };
  }
  async run() {
    const info = this.db.raw.prepare(this.sql).run(...normalize(this.params));
    return { success: true, results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
  }
}

export class LocalD1 {
  constructor(file) {
    this.file = file;
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL');
    this.raw.exec('PRAGMA synchronous = NORMAL');
    this.raw.exec('PRAGMA busy_timeout = 4000');
  }
  prepare(sql) { return new D1Statement(this, sql, []); }
  async exec(sql) { this.raw.exec(sql); return { count: 0 }; }
  async batch(statements) {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const out = [];
      for (const s of statements) out.push(await s.run());
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      try { this.raw.exec('ROLLBACK'); } catch (ignored) { /* already rolled back */ }
      throw err;
    }
  }
  close() { try { this.raw.close(); } catch (ignored) { /* already closed */ } }
}

class DOStorage {
  constructor(raw, id) { this.raw = raw; this.id = id; }
  async get(key) {
    const row = this.raw.prepare('SELECT value FROM do_state WHERE do_id = ? AND key = ?').get(this.id, key);
    return row ? JSON.parse(row.value) : undefined;
  }
  async put(key, value) {
    this.raw.prepare('INSERT INTO do_state (do_id, key, value) VALUES (?,?,?) ON CONFLICT(do_id, key) DO UPDATE SET value = excluded.value').run(this.id, key, JSON.stringify(value));
  }
  async delete(key) { this.raw.prepare('DELETE FROM do_state WHERE do_id = ? AND key = ?').run(this.id, key); }
}

function makeDoNamespace(workerModule, env, raw) {
  const entries = new Map();
  const idFromName = (name) => 'do:' + String(name);
  const get = (id) => ({
    id: id, name: id,
    fetch: async (input, init) => {
      let entry = entries.get(id);
      if (!entry) {
        const storage = new DOStorage(raw, id);
        const state = { id: id, storage: storage, blockConcurrencyWhile: async (fn) => fn(), waitUntil: () => {} };
        const instance = new workerModule.StationQuota(state, env);
        entry = { instance: instance, chain: Promise.resolve() };
        entries.set(id, entry);
      }
      const request = input instanceof Request ? input : new Request(String(input), init);
      const task = entry.chain.then(() => entry.instance.fetch(request));
      entry.chain = task.then(() => undefined, () => undefined);
      return task;
    }
  });
  return { idFromName: idFromName, get: get, newUniqueId: () => idFromName('u' + Math.random()), _entries: entries };
}

export class QueueSim {
  constructor(envRef, options) {
    this.envRef = envRef;
    this.handler = null;
    this.opts = options || {};
    this.chaos = new Set(String(this.opts.chaos || '').split(',').map((s) => s.trim()).filter(Boolean));
    this.items = [];
    this.kicked = false;
    this.closed = false;
    this.sent = 0;
    this.delivered = 0;
  }
  setHandler(fn) { this.handler = fn; }
  async send(body) { return this.sendBatch([body]); }
  async sendBatch(messages) {
    for (const body of messages) this.enqueue(body);
    this.kick();
    return { success: true };
  }
  enqueue(body) {
    this.sent += 1;
    this.items.push({ body: JSON.parse(JSON.stringify(body)), attempts: 0 });
    if (this.chaos.has('duplicate') && this.sent < 5000) {
      this.items.push({ body: JSON.parse(JSON.stringify(body)), attempts: 0 });
    }
  }
  kick() {
    if (this.kicked || this.closed) return;
    this.kicked = true;
    setImmediate(() => this.run());
  }
  async run() {
    this.kicked = false;
    if (this.closed) return;
    if (this.items.length === 0) return;
    if (!this.handler) { this.kicked = true; setImmediate(() => this.run()); return; }
    let batch = this.items.splice(0, 10);
    if (this.chaos.has('reorder')) batch = batch.slice().reverse();
    const self = this;
    const messages = batch.map((item) => ({
      id: 'msg_' + Math.random().toString(16).slice(2),
      body: item.body,
      attempts: item.attempts + 1,
      _acked: false,
      _retried: false,
      ack() { this._acked = true; },
      retry() { this._retried = true; }
    }));
    try {
      await this.handler({ messages: messages, queue: 'yanan-events' }, this.envRef, {});
    } catch (err) {
      for (const m of messages) m._retried = true;
    }
    this.delivered += messages.length;
    for (const m of messages) {
      if (m._retried && m.attempts < 6) this.items.push({ body: m.body, attempts: m.attempts });
    }
    if (this.items.length > 0) {
      this.kicked = true;
      setTimeout(() => this.run(), 2);
    }
  }
  close() { this.closed = true; }
}

export async function createRuntime(options) {
  const dataDir = path.resolve(options.dataDir);
  mkdirSync(dataDir, { recursive: true });
  const db = new LocalD1(path.join(dataDir, 'yanan.db'));
  const raw = db.raw;
  raw.exec('CREATE TABLE IF NOT EXISTS do_state (do_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (do_id, key))');
  const variant = String(options.variant || readFileSync(path.join(options.appDir, 'VARIANT'), 'utf8')).trim();
  const schema = variant === 'b' ? SCHEMA_B : SCHEMA_A;
  const seedInfo = await initDatabase(db, options.seedFile, schema);
  const workerModule = await import('./worker-' + variant + '.mjs');
  const env = { DB: db, __variant: variant };
  const queue = new QueueSim(env, { chaos: options.queueChaos || '' });
  env.QUEUE = queue;
  if (workerModule.StationQuota) env.STATIONS = makeDoNamespace(workerModule, env, raw);
  queue.setHandler(async (batch) => workerModule.default.queue(batch, env, {}));
  return { db: db, env: env, queue: queue, worker: workerModule.default, seedInfo: seedInfo, variant: variant, close() { queue.close(); db.close(); } };
}
