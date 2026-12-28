#!/usr/bin/env node
import { buildWeb, log, materialize, webDistDir } from './lib.mjs';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
const args = process.argv.slice(2);
let target = 'gold-a';
let port = '0';
let web = '';
let noBuild = false;
let passthrough = [];
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--target') target = args[++i];
  else if (a === '--port') port = args[++i];
  else if (a === '--web') web = args[++i];
  else if (a === '--no-build') noBuild = true;
  else passthrough.push(a);
}
const app = materialize(target, false);
let dist = web;
if (!dist) {
  dist = webDistDir(target);
  if (!noBuild && (!existsSync(dist) || !existsSync(dist + '/index.html'))) { buildWeb(target, false); }
}
log('starting ' + target + ' (web ' + (existsSync(dist) ? 'ready' : 'missing') + ')');
const child = spawn(process.execPath, [app + '/server/start.mjs', '--port', port, '--web', dist].concat(passthrough), { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code === null ? 1 : code));
