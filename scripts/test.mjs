#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { NODE, REPO_ROOT } from './lib.mjs';
const res = spawnSync(NODE, [path.join(REPO_ROOT, 'scripts', 'run-verifier.mjs'), '--target', 'gold-a', '--ui', '--json', path.join('.work', 'test-gold-a.json')], { cwd: REPO_ROOT, stdio: 'inherit', env: process.env });
process.exit(res.status === null ? 1 : res.status);
