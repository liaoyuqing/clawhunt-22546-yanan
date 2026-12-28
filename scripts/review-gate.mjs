#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { NODE, REPO_ROOT, buildWeb, log } from './lib.mjs';
const evidenceDir = path.join(REPO_ROOT, 'evidence');
mkdirSync(evidenceDir, { recursive: true });
const lines = [];
const out = (l) => { lines.push(l); log(l); };
const logFile = path.join(evidenceDir, 'AC3_review.txt');
out('review:gate command: pnpm review:gate (node scripts/review-gate.mjs)');
out('started ' + new Date().toISOString());
const rubric = JSON.parse(readFileSync(path.join(REPO_ROOT, 'verifier', 'rubric.json'), 'utf8'));
out('rubric items=' + rubric.items.length + ' threshold=' + rubric.threshold);
const reviewFile = path.join(REPO_ROOT, 'verifier', 'REVIEW.md');
const reviewText = existsSync(reviewFile) ? readFileSync(reviewFile, 'utf8') : '';
const reviewOk = /REVIEWED_BY_SECOND_PASS/.test(reviewText);
out('verifier/REVIEW.md present=' + existsSync(reviewFile) + ' second-pass marker=' + reviewOk);
const built = buildWeb('gold-a', true);
out('BUILD_OK gold-a');
const jsonPath = path.join(evidenceDir, 'AC3_results.json');
const res = spawnSync(NODE, [path.join(REPO_ROOT, 'verifier', 'run.mjs'), '--target', 'gold-a', '--web', built.webDist, '--ui', '--artifacts', path.join(evidenceDir, 'screenshots'), '--json', jsonPath], { cwd: REPO_ROOT, encoding: 'utf8', env: process.env, timeout: 600000 });
out('verifier exit=' + (res.status === null ? 'null' : res.status));
out((res.stdout || '').trim());
if (res.stderr) out('STDERR ' + (res.stderr || '').trim().slice(0, 2000));
let ok = res.status === 0 && rubric.items.length >= 50 && reviewOk;
if (existsSync(jsonPath)) {
  const report = JSON.parse(readFileSync(jsonPath, 'utf8'));
  out('API total=' + (report.api ? report.api.total : 'n/a') + ' passed=' + (report.api ? report.api.passed : 'n/a') + ' failed=' + (report.api ? report.api.failed : 'n/a'));
  out('UI total=' + (report.ui ? report.ui.total : 'n/a') + ' passed=' + (report.ui ? report.ui.passed : 'n/a') + ' failed=' + (report.ui ? report.ui.failed : 'n/a'));
  if (report.api && report.api.failed > 0) ok = false;
  if (report.ui && report.ui.failed > 0) ok = false;
} else { ok = false; out('results json missing'); }
out(ok ? 'REVIEWED_OK' : 'REVIEWED_FAIL');
writeFileSync(logFile, lines.join('\n') + '\n');
process.exit(ok ? 0 : 1);
