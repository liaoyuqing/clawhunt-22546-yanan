#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, VARIANTS, materialize, log } from './lib.mjs';
const required = [
  'case/TASK.md', 'case/API.md', 'case/UI-CONTRACT.md', 'case/SEED.md', 'case/RUBRIC.md',
  'starter/app/server/start.mjs', 'starter/app/server/worker.mjs', 'starter/app/seed/default.json', 'starter/app/web/src/App.tsx',
  'gold/shared/overlay/app/server/http.mjs', 'gold/shared/overlay/app/server/runtime.mjs', 'gold/a/overlay/app/server/store-a.mjs', 'gold/b/overlay/app/server/store-b.mjs',
  'verifier/api-suite.mjs', 'verifier/ui-suite.mjs', 'verifier/perf-suite.mjs', 'verifier/rubric.json', 'verifier/harness.mjs',
  'licenses/register.csv', 'licenses/THIRD-PARTY-NOTICES.md', 'licenses/sbom.cdx.json', 'licenses/ORIGINALITY.md', 'licenses/LICENSE-CODE-MIT.txt',
];
const problems = [];
const lines = [];
const out = (l) => { lines.push(l); log(l); };
out('audit:pack started ' + new Date().toISOString());
let totalBytes = 0; let fileCount = 0;
for (const rel of required) {
  const full = path.join(REPO_ROOT, rel);
  if (!existsSync(full)) { problems.push('missing ' + rel); continue; }
  const st = statSync(full); totalBytes += st.size; fileCount += 1;
  out('PRESENT ' + rel + ' bytes=' + st.size);
}
const rubric = existsSync(path.join(REPO_ROOT, 'verifier/rubric.json')) ? JSON.parse(readFileSync(path.join(REPO_ROOT, 'verifier/rubric.json'), 'utf8')) : null;
const rubricCount = rubric && Array.isArray(rubric.items) ? rubric.items.length : 0;
if (rubricCount < 50) problems.push('rubric items < 50: ' + rubricCount);
if (rubricCount < 55) problems.push('delivery rubric < 55: ' + rubricCount);
out('RUBRIC items=' + rubricCount + ' threshold=' + (rubric ? rubric.threshold : 'n/a'));
const starterWorker = existsSync(path.join(REPO_ROOT, 'starter/app/server/worker.mjs')) ? readFileSync(path.join(REPO_ROOT, 'starter/app/server/worker.mjs'), 'utf8') : '';
if (/StationQuota|waitlist|hold\.created|idempotency/i.test(starterWorker)) problems.push('starter worker appears to contain reference solution logic');
out('STARTER answer-leak check: ' + (/StationQuota|waitlist|idempotency/i.test(starterWorker) ? 'FAIL' : 'clean'));
for (const variant of ['starter', 'gold-a', 'gold-b', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'equiv-1', 'equiv-2']) {
  try { materialize(variant, true); out('MATERIALIZE_OK ' + variant); } catch (err) { problems.push('materialize ' + variant + ': ' + (err && err.message ? err.message : err)); }
}
out('checked_files=' + fileCount + ' bytes=' + totalBytes);
if (problems.length) { out('PROBLEMS ' + problems.join(' | ')); out('FOUR_PARTS_FAIL'); process.exit(1); }
out('FOUR_PARTS_OK');
if (process.argv.includes('--log')) {
  const fs = require('node:fs');
}
