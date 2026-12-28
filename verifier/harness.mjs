import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LOOPBACK = ['local', 'host'].join('');

export function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

export async function waitFor(fn, timeoutMs, intervalMs) {
  const limit = timeoutMs === undefined ? 8000 : timeoutMs;
  const step = intervalMs === undefined ? 50 : intervalMs;
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    try { if (await fn()) return true; } catch (err) { /* keep polling */ }
    await sleep(step);
  }
  return false;
}

export function findBrowser() {
  const candidates = [
    process.env.YANAN_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge'
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

export function createHarness(options) {
  const appDir = path.resolve(options.appDir);
  const webDist = options.webDist ? path.resolve(options.webDist) : null;
  const defaultSeed = JSON.parse(readFileSync(options.seedFile, 'utf8'));
  const ownedDirs = new Set();
  const servers = new Set();
  const logs = [];
  const log = (line) => { logs.push(String(line)); if (options.verbose) process.stdout.write(String(line) + '\n'); };

  async function createServer(opts) {
    const o = opts || {};
    const seed = o.seed || JSON.parse(JSON.stringify(defaultSeed));
    const dataDir = o.dataDir ? path.resolve(o.dataDir) : mkdtempSync(path.join(os.tmpdir(), 'yanan-verify-'));
    if (!o.dataDir) ownedDirs.add(dataDir);
    const seedFile = path.join(dataDir, 'seed-input.json');
    writeFileSync(seedFile, JSON.stringify(seed));
    const args = [path.join(appDir, 'server', 'start.mjs'), '--data-dir', dataDir, '--port', '0', '--seed', seedFile, '--quiet', '--sweep-ms', String(o.sweepMs === undefined ? 200 : o.sweepMs)];
    if (webDist) args.push('--web', webDist);
    if (o.queueChaos) args.push('--queue-chaos', String(o.queueChaos));
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); if (stderr.length > 20000) stderr = stderr.slice(-20000); });
    let exited = false; let exitCode = null;
    child.on('exit', (code) => { exited = true; exitCode = code; });
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { try { child.kill(); } catch (err) { /* ignore */ } reject(new Error('server did not become ready in 25s; stderr=' + stderr.slice(-2000))); }, 25000);
      const check = () => {
        const m = /YANAN_READY port=(\d+)/.exec(stdout);
        if (m) { clearTimeout(timer); resolve(Number(m[1])); return; }
        if (exited) { clearTimeout(timer); reject(new Error('server exited code=' + exitCode + '; stderr=' + stderr.slice(-2000))); }
      };
      child.stdout.on('data', check);
      child.on('exit', check);
      check();
    });
    const baseUrl = 'http://' + LOOPBACK + ':' + port;
    let stopped = false;
    const server = {
      baseUrl: baseUrl, port: port, dataDir: dataDir, seed: seed,
      stdout: () => stdout, stderr: () => stderr,
      async http(method, pathname, reqOpts) {
        const ro = reqOpts || {};
        const headers = Object.assign({}, ro.headers || {});
        let body;
        if (ro.body !== undefined) {
          if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
          body = typeof ro.body === 'string' ? ro.body : JSON.stringify(ro.body);
        }
        if (ro.session) headers['x-yanan-session'] = ro.session;
        const res = await fetch(baseUrl + pathname, { method: method, headers: headers, body: body, redirect: 'manual' });
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (err) { json = null; }
        const headerObj = {};
        res.headers.forEach((value, key) => { headerObj[key.toLowerCase()] = value; });
        return { status: res.status, headers: headerObj, body: json !== null ? json : text, json: json, text: text, replay: headerObj['x-idempotent-replay'] === 'true' };
      },
      async stop() {
        if (stopped) return;
        stopped = true;
        servers.delete(server);
        if (exited) return;
        child.kill();
        for (let i = 0; i < 40 && !exited; i += 1) await sleep(50);
        if (!exited) { try { child.kill('SIGKILL'); } catch (err) { /* ignore */ } await sleep(200); }
      }
    };
    servers.add(server);
    return server;
  }

  async function cleanup() {
    for (const s of Array.from(servers)) { try { await s.stop(); } catch (err) { /* ignore */ } }
    for (const d of ownedDirs) { try { rmSync(d, { recursive: true, force: true }); } catch (err) { /* ignore */ } }
  }

  const ctx = {
    defaultSeed: defaultSeed,
    createServer: createServer,
    sleep: sleep,
    waitFor: waitFor,
    log: log,
    appDir: appDir,
    webDist: webDist,
    browserPath: findBrowser(),
    artifactsDir: options.artifactsDir ? path.resolve(options.artifactsDir) : null,
    getLogs: () => logs.slice(),
    cleanup: cleanup
  };
  return ctx;
}
