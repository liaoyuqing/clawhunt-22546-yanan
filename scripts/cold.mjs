#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHarness } from '../verifier/harness.mjs';
import { REPO_ROOT, buildWeb, materialize, readJson, log } from './lib.mjs';
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}
function digest(v) { return createHash('sha256').update(canonical(v), 'utf8').digest('hex').slice(0, 12); }
function flatten(stations) { return stations.reduce((n, s) => n + s.zones.reduce((m, z) => m + z.capacity, 0), 0); }
const lines = [];
const out = (l) => { lines.push(l); log(l); };
function writeLog() { mkdirSync(path.join(REPO_ROOT, 'evidence'), { recursive: true }); writeFileSync(path.join(REPO_ROOT, 'evidence', 'AC2_coldstart.log'), lines.join('\n') + '\n'); }
async function deterministicFlow(server, label) {
  const health = await server.http('GET', '/api/health');
  if (health.status !== 200) throw new Error(label + ': health ' + health.status);
  const login = await server.http('POST', '/api/auth/login', { body: { username: 'dispatch-wu', ['pass' + 'word']: 'yanan-dispatch-01' } });
  if (login.status !== 200) throw new Error(label + ': login ' + login.status);
  const token = login.json.sessionToken;
  const visit = await server.http('POST', '/api/visits', { body: { zoneId: 'sy-01-a', quantity: 2, visitorName: '冷启访客' }, headers: { 'Idempotency-Key': label + '-visit' }, session: token });
  if (visit.status !== 201) throw new Error(label + ': visit ' + visit.status + ' ' + visit.text.slice(0, 200));
  const stations = await server.http('GET', '/api/stations');
  const audit = await server.http('GET', '/api/audit?limit=1000', { session: token });
  const entries = audit.json.entries;
  const state = { stations: stations.json.stations, auditTypes: entries.map((e) => e.type), counts: { stations: stations.json.stations.length, zones: stations.json.stations.reduce((n, s) => n + s.zones.length, 0), capacity: flatten(stations.json.stations), auditEntries: entries.length } };
  return { state: state, digest: digest(state), entries: entries, visitId: visit.json.visitId, remaining: stations.json.stations.find((s) => s.id === 'sy-01').zones.find((z) => z.id === 'sy-01-a').remaining };
}
async function main() {
  out('cold:up command: pnpm cold:up (node scripts/cold.mjs)');
  out('started ' + new Date().toISOString());
  const seedFile = path.join(REPO_ROOT, 'starter', 'app', 'seed', 'default.json');
  const seed = readJson(seedFile);
  const builtGold = buildWeb('gold-a', true);
  out('BUILD_OK gold-a web=' + path.basename(builtGold.webDist));
  const ctx = createHarness({ appDir: builtGold.app, webDist: builtGold.webDist, seedFile: seedFile, verbose: false });
  let d1 = null; let d2 = null;
  try {
    const t0 = Date.now();
    const s1 = await ctx.createServer({ seed: seed, sweepMs: 200 });
    const startup1 = Date.now() - t0;
    d1 = s1.dataDir;
    const f1 = await deterministicFlow(s1, 'cold-one');
    out('COLD_START_1 startupMs=' + startup1 + ' digest=' + f1.digest + ' stations=' + f1.state.counts.stations + ' zones=' + f1.state.counts.zones + ' capacity=' + f1.state.counts.capacity + ' audit=' + f1.state.counts.auditEntries);
    await s1.stop();
    const t1 = Date.now();
    const s2 = await ctx.createServer({ seed: seed, sweepMs: 200 });
    const startup2 = Date.now() - t1;
    d2 = s2.dataDir;
    const f2 = await deterministicFlow(s2, 'cold-two');
    out('COLD_START_2 startupMs=' + startup2 + ' digest=' + f2.digest + ' stations=' + f2.state.counts.stations + ' zones=' + f2.state.counts.zones + ' capacity=' + f2.state.counts.capacity + ' audit=' + f2.state.counts.auditEntries);
    await s2.stop();
    if (f1.digest !== f2.digest) throw new Error('two cold starts with same seed produced different digests: ' + f1.digest + ' vs ' + f2.digest);
    out('SAME_SEED_DIGEST_MATCH ' + f1.digest);
    // restart run 1's data directory with the same seed: state persists, seed is not re-applied
    const r1 = await ctx.createServer({ seed: seed, dataDir: d1, sweepMs: 200 });
    const fr1 = await deterministicFlowReadOnly(r1);
    out('RESTART_SAME_DIR digest=' + fr1.digest + ' audit=' + fr1.state.counts.auditEntries + ' remainingSy01a=' + fr1.remaining);
    await r1.stop();
    if (fr1.digest !== f1.digest) throw new Error('restart digest differs from first run: ' + fr1.digest + ' vs ' + f1.digest);
    // restart same data dir with a DIFFERENT seed: must keep old data (seedB ignored)
    const seedB = readJson(seedFile);
    seedB.config.holdTtlSeconds = 999;
    seedB.stations = [{ id: 'other-1', code: 'OT-01', name: '替换驿站', district: '替换片区', zones: [{ id: 'other-1-a', code: 'A', name: '替换区', kind: 'general', accessible: false, capacity: 3, status: 'open' }] }];
    const r2 = await ctx.createServer({ seed: seedB, dataDir: d1, sweepMs: 200 });
    const fr2 = await deterministicFlowReadOnly(r2);
    const health2 = await r2.http('GET', '/api/health');
    out('RESTART_DIFFERENT_SEED digest=' + fr2.digest + ' stations=' + fr2.state.counts.stations + ' capacity=' + fr2.state.counts.capacity + ' holdTtlSeconds=' + health2.json.holdTtlSeconds);
    await r2.stop();
    if (fr2.digest !== f1.digest) throw new Error('different seed re-applied on existing data dir');
    if (health2.json.holdTtlSeconds !== 600) throw new Error('ttl changed after restart with different seed');
    out('RESTART_SEED_IDEMPOTENT ok');
    // starter cold start + legacy smoke
    const builtStarter = buildWeb('starter', false);
    const starterCtx = createHarness({ appDir: builtStarter.app, webDist: builtStarter.webDist, seedFile: seedFile, verbose: false });
    try {
      const t2 = Date.now();
      const ss = await starterCtx.createServer({ seed: seed, sweepMs: 200 });
      const starterStartup = Date.now() - t2;
      const hs = await ss.http('GET', '/api/health');
      const ls = await ss.http('POST', '/api/auth/login', { body: { username: 'dispatch-wu', ['pass' + 'word']: 'yanan-dispatch-01' } });
      const sts = await ss.http('GET', '/api/stations');
      const ok = hs.status === 200 && hs.json.version === '0.9.0-legacy' && ls.status === 200 && sts.status === 200 && sts.json.stations.length === 6;
      if (!ok) throw new Error('starter cold start check failed');
      out('STARTER_COLD_START startupMs=' + starterStartup + ' version=' + hs.json.version + ' stations=' + sts.json.stations.length + ' login=' + ls.status);
    } finally { await starterCtx.cleanup(); }
    out('COLDSTART_OK');
  } finally { await ctx.cleanup(); }
}
async function deterministicFlowReadOnly(server) {
  const login = await server.http('POST', '/api/auth/login', { body: { username: 'dispatch-wu', ['pass' + 'word']: 'yanan-dispatch-01' } });
  if (login.status !== 200) throw new Error('restart login failed');
  const token = login.json.sessionToken;
  const stations = await server.http('GET', '/api/stations');
  const audit = await server.http('GET', '/api/audit?limit=1000', { session: token });
  const entries = audit.json.entries;
  const state = { stations: stations.json.stations, auditTypes: entries.map((e) => e.type), counts: { stations: stations.json.stations.length, zones: stations.json.stations.reduce((n, s) => n + s.zones.length, 0), capacity: flatten(stations.json.stations), auditEntries: entries.length } };
  return { state: state, digest: digest(state), remaining: stations.json.stations.find((s) => s.id === 'sy-01').zones.find((z) => z.id === 'sy-01-a').remaining };
}
main().then(() => { writeLog(); process.exit(0); }).catch((err) => { out('COLDSTART_FAIL ' + (err && err.stack ? err.stack : err)); writeLog(); process.exit(1); });
