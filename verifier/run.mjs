#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHarness } from './harness.mjs';
import { runApiSuite } from './api-suite.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--api-only') out.apiOnly = true;
    else if (a === '--no-api') out.noApi = true;
    else if (a === '--ui') out.ui = true;
    else if (a === '--perf') out.perf = true;
    else if (a === '--verbose') out.verbose = true;
    else if (a === '--target') out.target = argv[++i];
    else if (a === '--web') out.web = argv[++i];
    else if (a === '--json') out.json = argv[++i];
    else if (a === '--artifacts') out.artifacts = argv[++i];
    else if (a === '--perf-seconds') out.perfSeconds = Number(argv[++i]);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const lib = await import('../scripts/lib.mjs');
let targetName = args.target || 'gold-a';
let appDir;
let webDist;
const variant = lib.VARIANTS[targetName];
if (variant) {
  appDir = lib.materialize(targetName, true);
  webDist = args.web ? path.resolve(args.web) : lib.webDistDir(targetName);
  if ((args.ui || args.perf) && (!existsSync(path.join(webDist, 'index.html')) || args.web === undefined && !existsSync(webDist + '/index.html'))) {
    lib.buildWeb(targetName, false);
  }
} else {
  appDir = path.resolve(targetName);
  webDist = args.web ? path.resolve(args.web) : null;
}
if (!existsSync(path.join(appDir, 'server', 'start.mjs'))) {
  process.stderr.write('target app dir not found: ' + appDir + '\n');
  process.exit(2);
}
const seedFile = path.join(REPO_ROOT, 'starter', 'app', 'seed', 'default.json');
const artifacts = args.artifacts ? path.resolve(args.artifacts) : null;
if (artifacts) mkdirSync(artifacts, { recursive: true });
const ctx = createHarness({ appDir: appDir, webDist: webDist && existsSync(webDist) ? webDist : null, seedFile: seedFile, verbose: !!args.verbose, artifactsDir: artifacts });
const startedAt = new Date().toISOString();
const report = { target: targetName, variant: variant ? targetName : 'custom', startedAt: startedAt, appDir: variant ? '.work/' + targetName : 'external', api: null, ui: null, perf: null, ok: false };
let exitCode = 0;
try {
  if (!args.apiOnly || args.ui || args.perf) {
    // default (no flags) runs API plus UI when a web bundle is available
  }
  if (args.ui || args.perf || (!args.apiOnly && webDist && existsSync(path.join(webDist, 'index.html')))) {
    // UI runs after API
  }
  if (!args.noApi) {
    const api = await runApiSuite(ctx);
    report.api = { total: api.results.length, passed: api.passed, failed: api.failed, results: api.results };
    process.stdout.write('API_TESTS total=' + api.results.length + ' passed=' + api.passed + ' failed=' + api.failed + '\n');
    for (const f of api.failures) process.stdout.write('API_FAIL ' + f.name + ': ' + String(f.detail).slice(0, 400) + '\n');
    if (api.failed > 0) exitCode = 1;
  }
  const wantUi = args.ui || (!args.apiOnly && !args.noApi && webDist && existsSync(path.join(webDist, 'index.html')));
  if (wantUi) {
    if (!existsSync(path.join(webDist, 'index.html'))) { throw new Error('web bundle missing for UI suite: ' + webDist); }
    if (!ctx.browserPath) { throw new Error('no Chromium-family browser found; set YANAN_BROWSER'); }
    const { runUiSuite } = await import('./ui-suite.mjs');
    const ui = await runUiSuite(ctx);
    report.ui = ui;
    process.stdout.write('UI_TESTS total=' + ui.total + ' passed=' + ui.passed + ' failed=' + ui.failed + '\n');
    for (const f of ui.failures) process.stdout.write('UI_FAIL ' + f.name + ': ' + String(f.detail).slice(0, 400) + '\n');
    if (ui.failed > 0) exitCode = 1;
  }
  if (args.perf) {
    const { runPerfSuite } = await import('./perf-suite.mjs');
    const perf = await runPerfSuite(ctx, { seconds: args.perfSeconds || 180 });
    report.perf = perf;
    process.stdout.write('PERF ok=' + perf.ok + ' ' + JSON.stringify(perf.summary) + '\n');
    if (!perf.ok) exitCode = 1;
  }
  report.ok = exitCode === 0;
} catch (err) {
  report.error = String(err && err.stack ? err.stack : err);
  process.stderr.write('verifier error: ' + report.error + '\n');
  exitCode = 2;
} finally {
  report.finishedAt = new Date().toISOString();
  await ctx.cleanup();
}
if (args.json) { mkdirSync(path.dirname(path.resolve(args.json)), { recursive: true }); writeFileSync(path.resolve(args.json), JSON.stringify(report, null, 2) + '\n'); }
process.exit(exitCode);
