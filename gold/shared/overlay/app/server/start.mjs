#!/usr/bin/env node
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRuntime } from './runtime.mjs';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(APP_DIR, '..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) { out[key] = true; }
    else { out[key] = next; i += 1; }
  }
  return out;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json' };

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function serveStatic(req, res, webDir, pathname) {
  if (!webDir) { res.writeHead(404); res.end('not found'); return; }
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  let file = path.resolve(webDir, '.' + rel);
  if (!file.startsWith(path.resolve(webDir))) { res.writeHead(403); res.end('forbidden'); return; }
  if (!existsSync(file) || !statSync(file).isFile()) {
    const ext = path.extname(file);
    if (ext) { res.writeHead(404); res.end('not found'); return; }
    file = path.join(webDir, 'index.html');
  }
  try {
    const data = readFileSync(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': file.endsWith('index.html') || file.endsWith('sw.js') || file.endsWith('.webmanifest') ? 'no-cache' : 'public, max-age=3600' });
    res.end(data);
  } catch (err) { res.writeHead(500); res.end('read error'); }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dataDir = path.resolve(args['data-dir'] || path.join(ROOT_DIR, '.yanan-data'));
  const seedFile = path.resolve(args.seed || path.join(ROOT_DIR, 'seed', 'default.json'));
  const webDir = args.web ? path.resolve(args.web) : path.join(ROOT_DIR, 'web', 'dist');
  const port = Number(args.port === undefined ? 0 : args.port);
  const quiet = !!args.quiet;
  const sweepMs = args['sweep-ms'] === undefined ? 400 : Number(args['sweep-ms']);
  const runtime = await createRuntime({ dataDir: dataDir, seedFile: seedFile, appDir: APP_DIR, queueChaos: args['queue-chaos'] || '', variant: process.env.YANAN_VARIANT || undefined });
  if (!quiet) process.stdout.write('seed ' + JSON.stringify(runtime.seedInfo) + '\n');
  const worker = runtime.worker;
  const env = runtime.env;
  const ctx = { waitUntil() {} };
  let sweeping = false;
  const timer = sweepMs > 0 ? setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    Promise.resolve(worker.scheduled({ scheduledTime: Date.now(), cron: 'scheduled' }, env, ctx)).catch((err) => {
      if (!quiet) process.stderr.write('scheduled error ' + (err && err.message ? err.message : String(err)) + '\n');
    }).finally(() => { sweeping = false; });
  }, sweepMs) : null;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://loopback.invalid');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        const isBodyMethod = !(req.method === 'GET' || req.method === 'HEAD');
        const body = isBodyMethod ? await readBody(req) : undefined;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) { if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v)); }
        const request = new Request('http://loopback.invalid' + req.url, { method: req.method, headers: headers, body: body && body.length ? body : (isBodyMethod ? '' : undefined) });
        const response = await runtime.worker.fetch(request, env, ctx);
        const outHeaders = {};
        response.headers.forEach((v, k) => { if (k.toLowerCase() !== 'set-cookie') outHeaders[k] = v; });
        const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
        if (cookies.length) outHeaders['set-cookie'] = cookies;
        res.writeHead(response.status, outHeaders);
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('method not allowed'); return; }
      serveStatic(req, res, webDir, url.pathname);
    } catch (err) {
      if (!quiet) process.stderr.write('request error ' + (err && err.stack ? err.stack : String(err)) + '\n');
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: '服务内部错误' } }));
    }
  });
  server.listen(port, () => {
    const actual = server.address().port;
    process.stdout.write('YANAN_READY port=' + actual + '\n');
  });
  const shutdown = () => {
    if (timer) clearInterval(timer);
    try { server.close(); } catch (ignored) { /* closing */ }
    try { runtime.close(); } catch (ignored) { /* closing */ }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  process.stderr.write('startup failed: ' + (err && err.stack ? err.stack : String(err)) + '\n');
  process.exit(1);
});
