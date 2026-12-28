#!/usr/bin/env node
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, WORK_ROOT, log } from './lib.mjs';
const major = Number(process.versions.node.split('.')[0]);
const minor = Number(process.versions.node.split('.')[1]);
if (major < 22 || (major === 22 && minor < 5)) { process.stderr.write('Node.js >= 22.5 is required (found ' + process.versions.node + ')\n'); process.exit(1); }
for (const dir of ['case', 'starter', 'gold', 'verifier', 'licenses', 'evidence', 'run-logs']) {
  if (!existsSync(path.join(REPO_ROOT, dir))) mkdirSync(path.join(REPO_ROOT, dir), { recursive: true });
}
mkdirSync(WORK_ROOT, { recursive: true });
if (!existsSync(path.join(REPO_ROOT, 'node_modules', 'playwright-core'))) { process.stderr.write('dependencies missing: run pnpm install first\n'); process.exit(1); }
log('SETUP_OK node=' + process.versions.node + ' repo=' + path.basename(REPO_ROOT));
