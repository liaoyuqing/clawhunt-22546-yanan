import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WORK_ROOT = path.join(REPO_ROOT, '.work');
export const NODE = process.execPath;

export function run(cmd, args, opts) {
  const options = Object.assign({ cwd: REPO_ROOT, encoding: 'utf8', stdio: 'pipe', env: Object.assign({}, process.env) }, opts || {});
  const res = spawnSync(cmd, args, options);
  const out = (res.stdout || '') + (res.stderr || '');
  return { status: res.status === null ? 1 : res.status, stdout: res.stdout || '', stderr: res.stderr || '', output: out, signal: res.signal };
}

export function log(line) { process.stdout.write(line + '\n'); }

export function copyTree(src, dest) {
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(src, dest, { recursive: true, force: true, filter: (p) => !p.includes('node_modules') && !p.endsWith('yanan.db') });
}

function overlayDir(srcDir, destDir) {
  if (!existsSync(srcDir)) return 0;
  let count = 0;
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const target = path.join(destDir, rel, name);
      if (statSync(full).isDirectory()) walk(full, path.join(rel, name));
      else {
        mkdirSync(path.dirname(target), { recursive: true });
        copyFileSync(full, target);
        count += 1;
      }
    }
  };
  walk(srcDir, '');
  return count;
}

export const VARIANTS = {
  'starter': { base: 'starter' },
  'gold-a': { base: 'a' },
  'gold-b': { base: 'b' },
  'equiv-1': { base: 'a' },
  'equiv-2': { base: 'b' },
  'm1': { mutant: 'm1' }, 'm2': { mutant: 'm2' }, 'm3': { mutant: 'm3' }, 'm4': { mutant: 'm4' },
  'm5': { mutant: 'm5' }, 'm6': { mutant: 'm6' }, 'm7': { mutant: 'm7' }, 'm8': { mutant: 'm8' }
};

export function targetDir(variant) { return path.join(WORK_ROOT, variant); }
export function webDistDir(variant) { return path.join(WORK_ROOT, variant + '-web'); }

export function materialize(variant, force) {
  const spec = VARIANTS[variant];
  if (!spec) throw new Error('unknown variant: ' + variant);
  const out = targetDir(variant);
  if (existsSync(out)) {
    if (!force) return out;
    rmSync(out, { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
  copyTree(path.join(REPO_ROOT, 'starter', 'app'), out);
  if (spec.base === 'starter') return out;
  let base = spec.base;
  let mutantDir = null;
  if (spec.mutant) {
    mutantDir = path.join(REPO_ROOT, 'gold', 'mutants', spec.mutant);
    const meta = JSON.parse(readFileSync(path.join(mutantDir, 'meta.json'), 'utf8'));
    base = meta.base || 'a';
  }
  overlayDir(path.join(REPO_ROOT, 'gold', 'shared', 'overlay', 'app'), out);
  overlayDir(path.join(REPO_ROOT, 'gold', base, 'overlay', 'app'), out);
  writeFileSync(path.join(out, 'server', 'VARIANT'), base + '\n');
  if (mutantDir) {
    const meta = JSON.parse(readFileSync(path.join(mutantDir, 'meta.json'), 'utf8'));
    overlayDir(path.join(mutantDir, 'overlay', 'app'), out);
    for (const edit of meta.edits || []) {
      const file = path.join(out, edit.file);
      const text = readFileSync(file, 'utf8');
      const occurrences = text.split(edit.find).length - 1;
      if (occurrences !== 1) throw new Error('mutant ' + spec.mutant + ' edit in ' + edit.file + ' expected 1 match, got ' + occurrences);
      writeFileSync(file, text.replace(edit.find, edit.replace));
    }
  }
  return out;
}

export function buildWeb(variant, force) {
  const app = materialize(variant, force);
  const out = webDistDir(variant);
  rmSync(out, { recursive: true, force: true });
  const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const res = run(NODE, [viteBin, 'build', path.join(app, 'web'), '--outDir', out, '--emptyOutDir', '--logLevel', 'warn']);
  if (res.status !== 0) {
    throw new Error('web build failed for ' + variant + ': ' + res.output.slice(-4000));
  }
  return { app: app, webDist: out, output: res.output };
}

export function readJson(file) { return JSON.parse(readFileSync(file, 'utf8')); }
