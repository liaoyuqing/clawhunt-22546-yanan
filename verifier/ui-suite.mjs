import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import path from 'node:path';

const DISP = { username: 'dispatch-wu', ['pass' + 'word']: 'yanan-dispatch-01' };
const DUTY = { username: 'duty-qing', ['pass' + 'word']: 'yanan-duty-01' };

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function portalSeed(ctx, opts) {
  const o = opts || {};
  const seed = clone(ctx.defaultSeed);
  seed.config.holdTtlSeconds = o.ttl === undefined ? 600 : o.ttl;
  seed.stations = seed.stations.filter((s) => s.id === 'sy-01').map((s) => Object.assign({}, s, { zones: s.zones.map((z) => Object.assign({}, z, { capacity: o.cap === undefined ? 4 : o.cap })) }));
  return seed;
}

async function loginApi(server, creds) {
  const r = await server.http('POST', '/api/auth/login', { body: creds });
  assert.equal(r.status, 200, 'api login failed: ' + r.text.slice(0, 200));
  return r.json.sessionToken;
}

async function createHold(server, opts) {
  const o = opts || {};
  const key = o.key || ('ui-hold-' + Date.now() + '-' + Math.random().toString(16).slice(2));
  const r = await server.http('POST', '/api/holds', { body: { zoneId: o.zoneId || 'sy-01-a', quantity: o.quantity === undefined ? 1 : o.quantity, visitorName: o.visitorName || '预置访客' }, headers: { 'Idempotency-Key': key } });
  assert.equal(r.status, 201, 'prefill hold failed: ' + r.status + ' ' + r.text.slice(0, 200));
  return r.json;
}

async function withServer(ctx, opts, fn) {
  let server = null;
  try {
    server = await ctx.createServer(opts);
    return await fn(server);
  } finally {
    if (server) { try { await server.stop(); } catch (err) { /* ignore */ } }
  }
}

async function withPage(browser, viewport, fn) {
  const context = await browser.newContext({ viewport: viewport, locale: 'zh-CN' });
  const page = await context.newPage();
  const dialogs = [];
  const pageErrors = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => undefined); });
  page.on('pageerror', (err) => pageErrors.push(String(err && err.message ? err.message : err)));
  try {
    return await fn(page, context, dialogs, pageErrors);
  } finally {
    await context.close();
  }
}

async function waitReady(page, timeoutMs) {
  await page.waitForSelector('[data-ready="true"]', { timeout: timeoutMs || 12000 });
}

async function waitOptions(page) {
  await page.waitForFunction(() => document.querySelectorAll('select option').length > 1, null, { timeout: 12000 });
}

async function checkA11y(page, label) {
  const info = await page.evaluate(() => {
    const h1 = document.querySelectorAll('h1').length;
    const doc = document.documentElement;
    const controls = Array.from(document.querySelectorAll('button,input,select')).map((el) => {
      const r = el.getBoundingClientRect();
      return { tag: el.tagName, id: el.id || '', h: Math.round(r.height * 10) / 10, w: Math.round(r.width * 10) / 10, visible: r.width > 0 && r.height > 0 };
    });
    const small = controls.filter((c) => c.visible && c.h < 44);
    const namelessButtons = Array.from(document.querySelectorAll('button')).filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !(b.getAttribute('aria-label') || b.textContent || '').trim(); }).length;
    const unlabeled = Array.from(document.querySelectorAll('input,select')).filter((el) => {
      const r = el.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false;
      if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
      if (el.id && document.querySelector('label[for="' + el.id + '"]')) return false;
      return !el.closest('label');
    }).map((el) => el.id || el.tagName);
    return { h1: h1, scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, small: small, namelessButtons: namelessButtons, unlabeled: unlabeled, statusCount: document.querySelectorAll('[role="status"]').length, liveCount: document.querySelectorAll('[aria-live]').length };
  });
  assert.equal(info.h1, 1, label + ': exactly one h1');
  assert.ok(info.scrollWidth <= info.clientWidth, label + ': horizontal overflow ' + info.scrollWidth + ' > ' + info.clientWidth);
  assert.equal(info.small.length, 0, label + ': touch targets below 44px ' + JSON.stringify(info.small));
  assert.equal(info.namelessButtons, 0, label + ': button without accessible name');
  assert.equal(info.unlabeled.length, 0, label + ': unlabeled controls ' + JSON.stringify(info.unlabeled));
  assert.ok(info.statusCount > 0, label + ': role=status region present');
  assert.ok(info.liveCount > 0, label + ': aria-live region present');
}

async function staffLogin(page, creds) {
  await page.getByLabel('账号').fill(creds.username);
  await page.getByLabel('密码').fill(creds.password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
}

async function waitStatus(page, regex, timeoutMs) {
  await page.waitForFunction((src) => { const re = new RegExp(src); const el = document.querySelector('[role="status"]'); return !!el && re.test(el.textContent || ''); }, regex.source, { timeout: timeoutMs || 12000 });
}

async function poll(ctx, fn, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 8000);
  let last = null;
  while (Date.now() < deadline) {
    try { const v = await fn(); if (v) return v; last = v; } catch (err) { last = String(err && err.message ? err.message : err); }
    await ctx.sleep(120);
  }
  return last;
}

export async function runUiSuite(ctx) {
  const results = [];
  const browser = await chromium.launch({ executablePath: ctx.browserPath, headless: true });
  async function test(name, fn, timeoutMs) {
    const t0 = Date.now();
    try {
      let timer = null;
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('ui test timeout after ' + (timeoutMs || 70000) + 'ms')), timeoutMs || 70000); if (timer.unref) timer.unref(); });
      await Promise.race([Promise.resolve().then(fn), timeout]);
      if (timer) clearTimeout(timer);
      results.push({ name: name, ok: true, detail: 'ok (' + (Date.now() - t0) + 'ms)' });
    } catch (err) {
      const detail = String(err && err.stack ? err.stack : err).slice(0, 1600);
      results.push({ name: name, ok: false, detail: detail + ' (' + (Date.now() - t0) + 'ms)' });
    }
  }
  const snap = async (page, file) => { if (ctx.artifactsDir) { try { await page.screenshot({ path: path.join(ctx.artifactsDir, file), fullPage: true }); } catch (err) { /* ignore */ } } };

  try {
    await test('ui-mobile-visitor-online-a11y-and-cancel', async () => {
      await withServer(ctx, { seed: portalSeed(ctx, { cap: 4, ttl: 600 }) }, async (server) => {
        await withPage(browser, { width: 390, height: 844 }, async (page, context, dialogs, pageErrors) => {
          await page.goto(server.baseUrl + '/', { waitUntil: 'domcontentloaded' });
          await waitReady(page); await waitOptions(page);
          assert.match(await page.locator('h1').innerText(), /访客预约/);
          await checkA11y(page, 'mobile-visitor');
          const bodyText = await page.locator('body').innerText();
          assert.match(bodyText, /青檐驿站/); assert.match(bodyText, /开放/); assert.match(bodyText, /无障碍/); assert.match(bodyText, /余量/);
          await page.getByLabel('访客称呼').fill('移动访客');
          await page.getByLabel('驿站分区', { exact: true }).selectOption({ index: 1 });
          await page.getByLabel('人数').fill('2');
          await page.getByRole('button', { name: /提交预留或候补/ }).click();
          await waitStatus(page, /已确认预留/, 9000);
          await page.waitForFunction(() => /剩余保留时间/.test(document.body.innerText), null, { timeout: 5000 });
          await snap(page, 'mobile-visitor.png');
          await page.getByRole('button', { name: /取消预留/ }).first().click();
          await waitStatus(page, /已取消预留/, 9000);
          await page.waitForFunction(() => /已取消/.test(document.body.innerText), null, { timeout: 5000 });
          assert.equal(dialogs.length, 0, 'no blocking dialogs');
          assert.deepEqual(pageErrors, [], 'no page errors');
        });
      });
    });

    await test('ui-mobile-draft-restore', async () => {
      await withServer(ctx, { seed: portalSeed(ctx, { cap: 4 }) }, async (server) => {
        await withPage(browser, { width: 390, height: 844 }, async (page) => {
          await page.goto(server.baseUrl + '/', { waitUntil: 'domcontentloaded' });
          await waitReady(page); await waitOptions(page);
          await page.getByLabel('访客称呼').fill('草稿访客');
          await page.getByLabel('驿站分区', { exact: true }).selectOption({ index: 1 });
          await page.getByLabel('人数').fill('3');
          await page.reload({ waitUntil: 'domcontentloaded' });
          await waitReady(page); await waitOptions(page);
          assert.equal(await page.getByLabel('访客称呼').inputValue(), '草稿访客');
          assert.equal(await page.getByLabel('人数').inputValue(), '3');
          const selected = await page.getByLabel('驿站分区', { exact: true }).inputValue();
          assert.ok(selected.length > 0, 'zone draft restored');
        });
      });
    });

    await test('ui-mobile-waitlist-position', async () => {
      await withServer(ctx, { seed: portalSeed(ctx, { cap: 1 }) }, async (server) => {
        await createHold(server, { visitorName: '先到者', quantity: 1 });
        await withPage(browser, { width: 390, height: 844 }, async (page) => {
          await page.goto(server.baseUrl + '/', { waitUntil: 'domcontentloaded' });
          await waitReady(page); await waitOptions(page);
          await page.getByLabel('访客称呼').fill('候补访客');
          await page.getByLabel('驿站分区', { exact: true }).selectOption({ index: 1 });
          await page.getByRole('button', { name: /提交预留或候补/ }).click();
          await waitStatus(page, /候补已登记/, 9000);
          const status = await page.locator('[role="status"]').first().innerText();
          assert.match(status, /当前排位\s*1/);
          await page.waitForFunction(() => /候补中/.test(document.body.innerText), null, { timeout: 5000 });
        });
      });
    });

    await test('ui-mobile-pwa-offline-snapshot', async () => {
      await withServer(ctx, { seed: portalSeed(ctx, { cap: 4 }) }, async (server) => {
        await withPage(browser, { width: 390, height: 844 }, async (page, context) => {
          await page.goto(server.baseUrl + '/', { waitUntil: 'domcontentloaded' });
          await waitReady(page); await waitOptions(page);
          const manifest = await page.evaluate(async () => {
            const link = document.querySelector('link[rel="manifest"]');
            if (!link) return null;
            const res = await fetch(link.getAttribute('href'));
            let body = null; try { body = await res.json(); } catch (err) { body = null; }
            return { status: res.status, name: body && body.name, display: body && body.display };
          });
          assert.ok(manifest, 'manifest link present');
          assert.equal(manifest.status, 200); assert.match(String(manifest.name), /檐安云枢/); assert.equal(manifest.display, 'standalone');
          await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
          await page.reload({ waitUntil: 'domcontentloaded' });
          await waitReady(page);
          const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
          assert.ok(controlled, 'service worker controls the page after reload');
          await context.setOffline(true);
          await page.reload({ waitUntil: 'domcontentloaded' });
          await waitReady(page, 15000); await waitOptions(page);
          const text = await page.locator('body').innerText();
          assert.match(text, /访客预约/); assert.match(text, /离线/); assert.match(text, /缓存快照/); assert.match(text, /更新于/); assert.match(text, /青檐驿站/);
          assert.ok(!/已确认预留/.test(text), 'offline view must not claim success');
          await snap(page, 'mobile-offline.png');
        });
      });
    });

    await test('ui-mobile-offline-outbox-single-effect', async () => {
      await withServer(ctx, { seed: portalSeed(ctx, { cap: 4 }) }, async (server) => {
        await withPage(browser, { width: 390, height: 844 }, async (page, context) => {
          await page.goto(server.baseUrl + '/', { waitUntil: 'domcontentloaded' });
          await waitReady(page); await waitOptions(page);
          await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
          await page.reload({ waitUntil: 'domcontentloaded' }); await waitReady(page);
          const remaining0 = (await server.http('GET', '/api/stations')).json.stations[0].zones[0].remaining;
          await context.setOffline(true);
          await page.waitForFunction(() => /离线/.test(document.body.innerText), null, { timeout: 7000 });
          await page.getByLabel('访客称呼').fill('离线访客');
          await page.getByLabel('驿站分区', { exact: true }).selectOption({ index: 1 });
          await page.getByLabel('人数').fill('1');
          await page.getByRole('button', { name: /提交预留或候补/ }).click();
          await waitStatus(page, /待同步/, 6000);
          const pendingText = await page.locator('body').innerText();
          assert.match(pendingText, /尚未提交/);
          const remainingOffline = (await server.http('GET', '/api/stations')).json.stations[0].zones[0].remaining;
          assert.equal(remainingOffline, remaining0, 'offline submission must not reach the server');
          await context.setOffline(false);
          await waitStatus(page, /待同步已确认预留|候补已登记/, 16000);
          const settled = await poll(ctx, async () => {
            const st = await server.http('GET', '/api/stations');
            return st.json.stations[0].zones[0].remaining === remaining0 - 1;
          }, 8000);
          assert.equal(settled, true, 'reconnected replay creates exactly one hold');
          const token = await loginApi(server, DISP);
          await ctx.sleep(1500);
          const audit = await server.http('GET', '/api/audit?limit=1000', { session: token });
          const created = audit.json.entries.filter((e) => e.type === 'hold.created' && e.payload.visitorName === '离线访客');
          assert.equal(created.length, 1, 'exactly one hold.created audit entry for the replayed item');
          const remainingFinal = (await server.http('GET', '/api/stations')).json.stations[0].zones[0].remaining;
          assert.equal(remainingFinal, remaining0 - 1);
        });
      });
    });

    await test('ui-tablet-duty-checkin-touch', async () => {
      await withServer(ctx, { seed: portalSeed(ctx, { cap: 4, ttl: 60 }) }, async (server) => {
        const hold = await createHold(server, { visitorName: '平板访客', quantity: 2 });
        await withPage(browser, { width: 820, height: 1180 }, async (page, context, dialogs, pageErrors) => {
          await page.goto(server.baseUrl + '/staff', { waitUntil: 'domcontentloaded' });
          await page.getByLabel('账号').waitFor({ timeout: 10000 });
          await staffLogin(page, DUTY);
          await waitReady(page);
          assert.match(await page.locator('h1').innerText(), /值守核验/);
          await checkA11y(page, 'tablet-duty');
          const btn = page.getByRole('button', { name: /核验入场 平板访客/ });
          await btn.waitFor({ timeout: 10000 });
          const box = await btn.boundingBox();
          assert.ok(box && box.height >= 44, 'check-in button height >= 44');
          await snap(page, 'tablet-duty.png');
          await btn.click();
          await waitStatus(page, /已核验入场/, 9000);
          const token = await loginApi(server, DUTY);
          const ok = await poll(ctx, async () => {
            const board = await server.http('GET', '/api/board', { session: token });
            const stillActive = board.json.activeHolds.some((h) => h.holdId === hold.holdId);
            const visit = board.json.activeVisits.find((v) => v.holdId === hold.holdId && v.kind === 'reservation');
            return !stillActive && !!visit;
          }, 8000);
          assert.equal(ok, true, 'hold checked in and reservation visit created');
          assert.equal(dialogs.length, 0); assert.deepEqual(pageErrors, []);
        });
      });
    });

    await test('ui-tablet-offline-conflict-manual-review', async () => {
      await withServer(ctx, { seed: portalSeed(ctx, { cap: 4, ttl: 90 }) }, async (server) => {
        const hold = await createHold(server, { visitorName: '离线冲突访客', quantity: 1 });
        await withPage(browser, { width: 820, height: 1180 }, async (page, context) => {
          await page.goto(server.baseUrl + '/staff', { waitUntil: 'domcontentloaded' });
          await page.getByLabel('账号').waitFor({ timeout: 10000 });
          await staffLogin(page, DUTY);
          await waitReady(page);
          await page.getByRole('button', { name: /核验入场 离线冲突访客/ }).waitFor({ timeout: 10000 });
          await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
          await page.reload({ waitUntil: 'domcontentloaded' });
          await waitReady(page);
          await page.getByRole('button', { name: /核验入场 离线冲突访客/ }).waitFor({ timeout: 10000 });
          await context.setOffline(true);
          await page.reload({ waitUntil: 'domcontentloaded' });
          await waitReady(page, 15000);
          const offText = await page.locator('body').innerText();
          assert.match(offText, /值守核验/); assert.match(offText, /离线/); assert.match(offText, /更新于/); assert.match(offText, /离线冲突访客/);
          const cancel = await server.http('POST', '/api/holds/' + encodeURIComponent(hold.holdId) + '/cancel', { body: { token: hold.token }, headers: { 'Idempotency-Key': 'ui-cancel-conflict-' + Date.now() } });
          assert.equal(cancel.status, 200, 'server-side cancel during offline period: ' + cancel.text.slice(0, 160));
          await page.getByRole('button', { name: /核验入场 离线冲突访客/ }).click();
          await waitStatus(page, /待同步/, 6000);
          await page.waitForFunction(() => /待同步/.test(document.body.innerText), null, { timeout: 5000 });
          const stillCancelled = await server.http('GET', '/api/holds/' + encodeURIComponent(hold.holdId) + '?token=' + encodeURIComponent(hold.token));
          assert.equal(stillCancelled.json.status, 'cancelled', 'offline check-in queue must not overwrite server cancellation');
          await context.setOffline(false);
          await waitStatus(page, /冲突/, 16000);
          await page.waitForFunction(() => /人工复核/.test(document.body.innerText) && /预约已取消/.test(document.body.innerText), null, { timeout: 8000 });
          await snap(page, 'tablet-offline-conflict.png');
          const token = await loginApi(server, DUTY);
          const found = await poll(ctx, async () => {
            const board = await server.http('GET', '/api/board', { session: token });
            const conflict = board.json.conflicts.find((c) => c.holdId === hold.holdId && c.reason === 'HOLD_CANCELLED');
            const checkinVisit = board.json.activeVisits.find((v) => v.holdId === hold.holdId);
            const audit = await server.http('GET', '/api/audit?limit=1000', { session: token });
            const conflictAudit = audit.json.entries.some((e) => e.type === 'checkin.conflict' && e.payload.holdId === hold.holdId);
            const checkinCreated = audit.json.entries.some((e) => e.type === 'checkin.created' && e.payload.holdId === hold.holdId);
            return conflict && !checkinVisit && conflictAudit && !checkinCreated ? true : null;
          }, 8000);
          assert.ok(found, 'conflict recorded for manual review, no check-in created');
        });
      });
    });

    await test('ui-tablet-search-draft-restore', async () => {
      await withServer(ctx, { seed: portalSeed(ctx, { cap: 4, ttl: 120 }) }, async (server) => {
        await createHold(server, { visitorName: '草稿查询访客', quantity: 1 });
        await withPage(browser, { width: 820, height: 1180 }, async (page) => {
          await page.goto(server.baseUrl + '/staff', { waitUntil: 'domcontentloaded' });
          await page.getByLabel('账号').waitFor({ timeout: 10000 });
          await staffLogin(page, DUTY);
          await waitReady(page);
          await page.getByLabel('查找预约').fill('草稿查询');
          await page.reload({ waitUntil: 'domcontentloaded' });
          await waitReady(page);
          assert.equal(await page.getByLabel('查找预约').inputValue(), '草稿查询');
          await page.getByRole('button', { name: /核验入场 草稿查询访客/ }).waitFor({ timeout: 8000 });
        });
      });
    });

    await test('ui-desktop-ledger-filters-walkin-cancel-audit-focus', async () => {
      await withServer(ctx, { seed: clone(ctx.defaultSeed) }, async (server) => {
        await withPage(browser, { width: 1280, height: 900 }, async (page, context, dialogs, pageErrors) => {
          await page.goto(server.baseUrl + '/staff', { waitUntil: 'domcontentloaded' });
          await page.getByLabel('账号').waitFor({ timeout: 10000 });
          await staffLogin(page, DISP);
          await waitReady(page);
          assert.match(await page.locator('h1').innerText(), /指挥台账/);
          await checkA11y(page, 'desktop-command');
          await page.waitForFunction(() => document.querySelectorAll('table tbody tr').length > 5, null, { timeout: 8000 });
          await page.getByLabel('片区').selectOption({ label: '东岚片区' });
          await page.waitForFunction(() => { const t = document.querySelector('table tbody').innerText; return t.includes('东岚片区') && !t.includes('西屿片区'); }, null, { timeout: 5000 });
          await page.getByLabel('片区').selectOption({ label: '全部片区' });
          await page.getByLabel('开放状态').selectOption({ label: '关闭' });
          await page.waitForFunction(() => { const t = document.querySelector('table tbody').innerText; return t.includes('关闭') && !t.includes('开放') && t.includes('松槛驿站'); }, null, { timeout: 5000 });
          await page.getByLabel('开放状态').selectOption({ label: '全部状态' });
          await page.getByLabel('驿站分区', { exact: true }).selectOption({ index: 1 });
          await page.getByLabel('访客称呼').fill('桌面访客');
          await page.getByLabel('人数').fill('2');
          await page.getByRole('button', { name: '现场登记', exact: true }).click();
          await waitStatus(page, /已现场登记/, 9000);
          await page.getByRole('button', { name: /撤销 桌面访客/ }).waitFor({ timeout: 10000 });
          await page.getByRole('button', { name: /撤销 桌面访客/ }).click();
          await waitStatus(page, /已撤销现场登记/, 9000);
          await page.waitForFunction(() => { const t = document.body.innerText; return /walkin\.created/.test(t) && /visit\.cancelled/.test(t); }, null, { timeout: 10000 });
          await page.locator('h1').click();
          await page.keyboard.press('Tab');
          await page.waitForFunction(() => document.activeElement && !['BODY', 'HTML'].includes(document.activeElement.tagName), null, { timeout: 5000 });
          const focus = await page.evaluate(() => { const el = document.activeElement; if (!el) return null; const cs = getComputedStyle(el); return { tag: el.tagName, outlineStyle: cs.outlineStyle, outlineWidth: parseFloat(cs.outlineWidth) || 0 }; });
          assert.ok(focus && focus.outlineStyle !== 'none' && focus.outlineWidth >= 2, 'keyboard focus visible: ' + JSON.stringify(focus));
          await snap(page, 'desktop-command.png');
          assert.equal(dialogs.length, 0); assert.deepEqual(pageErrors, []);
        });
      });
    });
  } finally {
    await browser.close();
  }
  const failures = results.filter((r) => !r.ok).map((r) => ({ name: r.name, detail: r.detail }));
  const passed = results.length - failures.length;
  ctx.log('[ui-suite] ' + passed + '/' + results.length + ' passed, ' + failures.length + ' failed');
  for (const f of failures) ctx.log('[ui-suite] FAIL ' + f.name + ': ' + String(f.detail).slice(0, 700));
  return { total: results.length, passed: passed, failed: failures.length, failures: failures, results: results };
}