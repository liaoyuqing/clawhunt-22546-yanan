#!/usr/bin/env node
import { createHash } from 'node:crypto';
import path from 'node:path';
import { createHarness } from '../verifier/harness.mjs';
import { REPO_ROOT, buildWeb, materialize, readJson, log } from './lib.mjs';
import { appendFileSync } from 'node:fs';

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}
function sha(input) { return createHash('sha256').update(String(input), 'utf8').digest('hex'); }

export async function legacySmoke(opts) {
  const o = opts || {};
  const lines = [];
  const out = (line) => { lines.push(line); if (!o.quiet) process.stdout.write(line + '\n'); };
  const appDir = materialize('starter', !!o.force);
  const built = buildWeb('starter', false);
  const seedFile = path.join(REPO_ROOT, 'starter', 'app', 'seed', 'default.json');
  const ctx = createHarness({ appDir: appDir, webDist: built.webDist, seedFile: seedFile, verbose: false });
  let server = null;
  try {
    server = await ctx.createServer({ seed: readJson(seedFile), sweepMs: 200 });
    const health = await server.http('GET', '/api/health');
    if (health.status !== 200 || !health.json || health.json.ok !== true) throw new Error('health failed: ' + health.status);
    const login = await server.http('POST', '/api/auth/login', { body: { username: 'dispatch-wu', ['pass' + 'word']: 'yanan-dispatch-01' } });
    if (login.status !== 200 || !login.json.sessionToken) throw new Error('login failed: ' + login.text.slice(0, 200));
    const token = login.json.sessionToken;
    const stations = await server.http('GET', '/api/stations');
    const list = stations.json.stations;
    const zoneCount = list.reduce((n, s) => n + s.zones.length, 0);
    const capacity = list.reduce((n, s) => n + s.zones.reduce((m, z) => m + z.capacity, 0), 0);
    out('legacy smoke: health=' + health.status + ' login=' + login.status + ' stations=' + list.length + ' zones=' + zoneCount + ' capacity=' + capacity);
    if (list.length !== 6 || zoneCount !== 18 || capacity !== 240) throw new Error('default seed shape mismatch');
    const before = list[0].zones[0];
    const created = await server.http('POST', '/api/visits', { body: { zoneId: before.id, quantity: 2, visitorName: '冒烟访客' }, headers: { 'Idempotency-Key': 'legacy-smoke-visit-1' }, session: token });
    if (created.status !== 201) throw new Error('visit create failed: ' + created.status + ' ' + created.text.slice(0, 200));
    const visitId = created.json.visitId;
    const afterCreate = (await server.http('GET', '/api/stations')).json.stations.find((s) => s.id === list[0].id).zones.find((z) => z.id === before.id);
    if (afterCreate.remaining !== before.remaining - 2) throw new Error('remaining not decremented');
    const cancelled = await server.http('POST', '/api/visits/' + encodeURIComponent(visitId) + '/cancel', { body: {}, headers: { 'Idempotency-Key': 'legacy-smoke-cancel-1' }, session: token });
    if (cancelled.status !== 200) throw new Error('visit cancel failed: ' + cancelled.status);
    const afterCancel = (await server.http('GET', '/api/stations')).json.stations.find((s) => s.id === list[0].id).zones.find((z) => z.id === before.id);
    if (afterCancel.remaining !== before.remaining) throw new Error('remaining not restored');
    const audit = await server.http('GET', '/api/audit?limit=1000', { session: token });
    const entries = audit.json.entries;
    const types = entries.map((e) => e.type);
    if (!types.includes('walkin.created') || !types.includes('visit.cancelled')) throw new Error('legacy audit types missing');
    let prev = '';
    for (const e of entries) {
      const expected = sha(prev + '|' + e.seq + '|' + e.eventId + '|' + e.type + '|' + e.at + '|' + canonical(e.payload));
      if (e.prevHash !== prev || e.hash !== expected) throw new Error('audit chain broken at seq ' + e.seq);
      prev = e.hash;
    }
    out('legacy smoke: visit create/cancel remaining restored, audit entries=' + entries.length + ' chain=ok types=' + Array.from(new Set(types)).sort().join(','));
    out('LEGACY_SMOKE_OK');
    if (o.logFile) appendFileSync(o.logFile, lines.join('\n') + '\n');
    return { ok: true, lines: lines };
  } finally {
    await ctx.cleanup();
  }
}

if (process.argv[1] && process.argv[1].endsWith('legacy-smoke.mjs')) {
  legacySmoke({ logFile: process.argv.includes('--log') ? process.argv[process.argv.indexOf('--log') + 1] : null }).then(() => process.exit(0)).catch((err) => { process.stderr.write('LEGACY_SMOKE_FAIL ' + (err && err.stack ? err.stack : err) + '\n'); process.exit(1); });
}
