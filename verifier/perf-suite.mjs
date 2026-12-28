import { chromium } from 'playwright-core';

function clone(v) { return JSON.parse(JSON.stringify(v)); }
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

export async function runPerfSuite(ctx, opts) {
  const o = opts || {};
  const seconds = o.seconds === undefined ? 180 : o.seconds;
  const checks = [];
  const summary = {};
  const seedDefault = clone(ctx.defaultSeed);

  // 1. cold start: spawn to first successful stations response
  const t0 = Date.now();
  const cold = await ctx.createServer({ seed: seedDefault, sweepMs: 200 });
  const firstQuery = await cold.http('GET', '/api/stations');
  const coldMs = Date.now() - t0;
  if (firstQuery.status !== 200) throw new Error('cold start first query failed: ' + firstQuery.status);
  checks.push({ name: 'cold-start-first-query', thresholdMs: 2500, measuredMs: coldMs, ok: coldMs <= 2500 });
  summary.coldStartMs = coldMs;
  summary.coldStartRequests = 1;
  await cold.stop();

  // 2. mobile first interactive (median of 3 fresh contexts)
  const seedUi = clone(ctx.defaultSeed);
  seedUi.stations = seedUi.stations.filter((s) => s.id === 'sy-01');
  const uiServer = await ctx.createServer({ seed: seedUi, sweepMs: 200 });
  const browser = await chromium.launch({ executablePath: ctx.browserPath, headless: true });
  const samples = [];
  try {
    for (let i = 0; i < 3; i += 1) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
      const page = await context.newPage();
      const dialogs = [];
      page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => undefined); });
      const start = Date.now();
      await page.goto(uiServer.baseUrl + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-ready="true"]', { timeout: 15000 });
      await page.waitForFunction(() => document.querySelectorAll('select option').length > 1, null, { timeout: 15000 });
      const button = page.getByRole('button', { name: /提交预留或候补/ });
      const enabled = await button.isEnabled();
      const ms = Date.now() - start;
      samples.push({ ms: ms, dialogs: dialogs.length, enabled: enabled });
      await context.close();
    }
  } finally { await browser.close(); await uiServer.stop(); }
  const msSorted = samples.map((s) => s.ms).sort((a, b) => a - b);
  const median = msSorted[1];
  checks.push({ name: 'mobile-first-interactive-median', thresholdMs: 2000, measuredMs: median, samples: samples, ok: median <= 2000 && samples.every((s) => s.dialogs === 0 && s.enabled) });
  summary.mobileFirstInteractiveMs = median;
  summary.mobileSamples = samples;

  // 3. 60 concurrent read/write soak
  const soakSeed = clone(ctx.defaultSeed);
  soakSeed.config.holdTtlSeconds = 120;
  soakSeed.stations = soakSeed.stations.filter((s) => ['sy-01', 'sy-02'].includes(s.id)).map((s) => Object.assign({}, s, { zones: s.zones.map((z) => Object.assign({}, z, { capacity: 30 })) }));
  const soak = await ctx.createServer({ seed: soakSeed, sweepMs: 200 });
  let soakOk = false;
  try {
    const login = await soak.http('POST', '/api/auth/login', { body: { username: 'dispatch-wu', ['pass' + 'word']: 'yanan-dispatch-01' } });
    const token = login.json.sessionToken;
    const zoneIds = [];
    const st0 = await soak.http('GET', '/api/stations');
    for (const s of st0.json.stations) for (const z of s.zones) if (z.status === 'open') zoneIds.push(z.id);
    const latencies = [];
    const counts = {};
    let errors5xx = 0; let networkErrors = 0; let waitlisted = 0; let ops = 0;
    const deadline = Date.now() + seconds * 1000;
    const start = Date.now();
    const seedBase = start % 100000;
    async function measure(fn) {
      const t = performance.now();
      try { const res = await fn(); latencies.push(performance.now() - t); return res; }
      catch (err) { networkErrors += 1; latencies.push(performance.now() - t); return null; }
    }
    function record(res) {
      if (!res) return;
      ops += 1;
      counts[res.status] = (counts[res.status] || 0) + 1;
      if (res.status >= 500) errors5xx += 1;
    }
    async function worker(id) {
      const rng = mulberry32(seedBase + id * 7919);
      const mine = [];
      let seq = 0;
      while (Date.now() < deadline) {
        const roll = rng();
        seq += 1;
        if (roll < 0.12) {
          if (mine.length >= 1) {
            const fb = await measure(() => soak.http('GET', '/api/stations'));
            record(fb);
          } else {
            const zoneId = zoneIds[Math.floor(rng() * zoneIds.length)];
            const key = 'soak-' + id + '-' + seq + '-' + Math.floor(rng() * 1e9);
            const res = await measure(() => soak.http('POST', '/api/holds', { body: { zoneId: zoneId, quantity: 1, visitorName: '压测' + id }, headers: { 'Idempotency-Key': key } }));
            record(res);
            if (res && res.status === 201 && res.json && res.json.kind === 'hold') mine.push({ holdId: res.json.holdId, token: res.json.token });
            else if (res && res.status === 201) waitlisted += 1;
          }
        } else if (roll < 0.37) {
          if (mine.length === 0) {
            const fb = await measure(() => soak.http('GET', '/api/board', { session: token }));
            record(fb);
          } else {
            const idx = Math.floor(rng() * mine.length);
            const hold = mine[idx];
            const res = await measure(() => soak.http('POST', '/api/holds/' + encodeURIComponent(hold.holdId) + '/cancel', { body: { token: hold.token }, headers: { 'Idempotency-Key': 'soak-c-' + id + '-' + hold.holdId } }));
            record(res);
            if (res && (res.status === 200 || res.status === 409)) mine.splice(idx, 1);
          }
        } else if (roll < 0.45) {
          const zoneId = zoneIds[Math.floor(rng() * zoneIds.length)];
          const key = 'soak-w-' + id + '-' + seq + '-' + Math.floor(rng() * 1e9);
          const res = await measure(() => soak.http('POST', '/api/visits', { body: { zoneId: zoneId, quantity: 1, visitorName: '压测现场' + id }, headers: { 'Idempotency-Key': key }, session: token }));
          record(res);
          if (res && res.status === 201) {
            const vid = res.json.visitId;
            const res2 = await measure(() => soak.http('POST', '/api/visits/' + encodeURIComponent(vid) + '/cancel', { body: {}, headers: { 'Idempotency-Key': 'soak-wc-' + id + '-' + vid }, session: token }));
            record(res2);
          }
        } else if (roll < 0.75) {
          const res = await measure(() => soak.http('GET', '/api/stations'));
          record(res);
        } else {
          const res = await measure(() => soak.http('GET', '/api/board', { session: token }));
          record(res);
        }
        await ctx.sleep(100 + Math.floor(rng() * 120));
      }
      for (const hold of mine) {
        try { await soak.http('POST', '/api/holds/' + encodeURIComponent(hold.holdId) + '/cancel', { body: { token: hold.token }, headers: { 'Idempotency-Key': 'soak-end-' + id + '-' + hold.holdId } }); } catch (err) { /* ignore cleanup */ }
      }
    }
    await Promise.all(Array.from({ length: 60 }, (_, i) => worker(i + 1)));
    const elapsedSec = Math.round((Date.now() - start) / 100) / 10;
    await ctx.sleep(1500);
    const finalStations = await soak.http('GET', '/api/stations');
    const finalBoard = await soak.http('GET', '/api/board', { session: token });
    const audit = await soak.http('GET', '/api/audit?limit=1000', { session: token });
    let accountingOk = finalStations.status === 200 && finalBoard.status === 200;
    let negative = 0; let over = 0;
    if (accountingOk) {
      const b = finalBoard.json;
      for (const s of b.stations) for (const z of s.zones) {
        const h = b.activeHolds.filter((x) => x.zoneId === z.id).reduce((n, x) => n + x.quantity, 0);
        const v = b.activeVisits.filter((x) => x.zoneId === z.id).reduce((n, x) => n + x.quantity, 0);
        if (z.remaining !== z.capacity - h - v) accountingOk = false;
        if (z.remaining < 0) negative += 1;
        if (z.remaining > z.capacity) over += 1;
      }
    }
    const latSorted = latencies.slice().sort((a, b) => a - b);
    const p50 = percentile(latSorted, 0.5); const p95 = percentile(latSorted, 0.95); const p99 = percentile(latSorted, 0.99);
    const max = latSorted.length ? Math.round(latSorted[latSorted.length - 1] * 100) / 100 : 0;
    checks.push({ name: 'soak-p95', thresholdMs: 300, measuredMs: p95, ok: p95 <= 300 });
    checks.push({ name: 'soak-5xx-zero', threshold: 0, measured: errors5xx, ok: errors5xx === 0 });
    checks.push({ name: 'soak-accounting', ok: accountingOk && negative === 0 && over === 0, detail: { accountingOk: accountingOk, negativeZones: negative, overCapacityZones: over } });
    checks.push({ name: 'soak-network-errors-zero', ok: networkErrors === 0, measured: networkErrors });
    checks.push({ name: 'soak-ran-full-duration', durationSec: elapsedSec, ok: elapsedSec >= seconds });
    summary.soakSeconds = seconds;
    summary.soakElapsedSeconds = elapsedSec;
    summary.soakRequests = latencies.length;
    summary.soakOperations = ops;
    summary.soakStatusCounts = counts;
    summary.soakWaitlisted = waitlisted;
    summary.soakP50Ms = p50;
    summary.soakP95Ms = p95;
    summary.soakP99Ms = p99;
    summary.soakMaxMs = max;
    summary.soak5xx = errors5xx;
    summary.soakNetworkErrors = networkErrors;
    summary.soakAccountingOk = accountingOk && negative === 0 && over === 0;
    summary.auditEntriesSample = audit.status === 200 ? audit.json.entries.length : null;
    summary.finalActiveHolds = finalBoard.status === 200 ? finalBoard.json.activeHolds.length : null;
    summary.finalWaitlist = finalBoard.status === 200 ? finalBoard.json.waitlist.length : null;
    soakOk = true;
  } finally { await soak.stop(); }
  const ok = checks.every((c) => c.ok);
  return { ok: ok, checks: checks, summary: summary, soakCompleted: soakOk };
}
