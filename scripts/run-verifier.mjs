#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { NODE, REPO_ROOT, VARIANTS, buildWeb, log } from './lib.mjs';
const args = process.argv.slice(2);
let target = 'gold-a'; const passthrough = []; let wantUi = false; let wantPerf = false; let jsonOut = null;
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--target') target = args[++i];
  else if (a === '--ui') { wantUi = true; }
  else if (a === '--perf') { wantPerf = true; passthrough.push(a); }
  else if (a === '--perf-seconds') { passthrough.push(a, args[++i]); }
  else if (a === '--api-only') passthrough.push(a);
  else if (a === '--json') jsonOut = args[++i];
  else if (a === '--artifacts') passthrough.push(a, args[++i]);
}
if (!VARIANTS[target]) { process.stderr.write('unknown target variant: ' + target + '\n'); process.exit(2); }
let webDist = null;
if (wantUi || wantPerf) {
  const built = buildWeb(target, true);
  webDist = built.webDist;
  log('BUILD_OK target=' + target + ' web=' + path.basename(webDist));
}
const runArgs = [path.join(REPO_ROOT, 'verifier', 'run.mjs'), '--target', target];
if (webDist) runArgs.push('--web', webDist);
if (wantUi) runArgs.push('--ui');
if (jsonOut) runArgs.push('--json', jsonOut);
for (const a of passthrough) runArgs.push(a);
const res = spawnSync(NODE, runArgs, { cwd: REPO_ROOT, stdio: 'inherit', env: process.env });
process.exit(res.status === null ? 1 : res.status);
