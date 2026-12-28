import { DatabaseSync } from 'node:sqlite';

function normalize(params) {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

class D1Statement {
  constructor(db, sql, params) {
    this.db = db;
    this.sql = sql;
    this.params = params || [];
  }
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
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL');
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
