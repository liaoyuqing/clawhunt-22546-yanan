#!/usr/bin/env node
import { buildWeb, log } from './lib.mjs';
const args = process.argv.slice(2);
let target = 'starter';
let force = false;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--target') target = args[++i];
  else if (args[i] === '--force') force = true;
}
try {
  const built = buildWeb(target, force);
  log('BUILD_OK target=' + target + ' web=' + built.webDist);
} catch (err) {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
}
