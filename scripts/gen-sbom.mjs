#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, log } from './lib.mjs';
const SPDX = { MIT: 'MIT', 'Apache-2.0': 'Apache-2.0', ISC: 'ISC', 'BSD-2-Clause': 'BSD-2-Clause', 'BSD-3-Clause': 'BSD-3-Clause', '0BSD': '0BSD', 'BlueOak-1.0.0': 'BlueOak-1.0.0', 'Python-2.0': 'Python-2.0', 'CC0-1.0': 'CC0-1.0', 'Artistic-2.0': 'Artistic-2.0' };

function collect() {
  const map = new Map();
  const pnpmDir = path.join(REPO_ROOT, 'node_modules', '.pnpm');
  if (!existsSync(pnpmDir)) return [];
  for (const entry of readdirSync(pnpmDir)) {
    const nm = path.join(pnpmDir, entry, 'node_modules');
    if (!existsSync(nm)) continue;
    for (const name of readdirSync(nm)) {
      if (name.startsWith('.')) continue;
      const fulls = name.startsWith('@') ? readdirSync(path.join(nm, name)).map((x) => path.join(name, x)) : [name];
      for (const full of fulls) {
        const pj = path.join(nm, full, 'package.json');
        if (!existsSync(pj)) continue;
        try { const p = JSON.parse(readFileSync(pj, 'utf8')); if (p.name && p.version) map.set(p.name + '@' + p.version, { name: p.name, version: p.version }); } catch (err) { /* skip */ }
      }
    }
  }
  return Array.from(map.values());
}

function pkgDir(name, version) {
  const pnpmDir = path.join(REPO_ROOT, 'node_modules', '.pnpm');
  const prefix = name.replace('/', '+') + '@' + version;
  if (!existsSync(pnpmDir)) return null;
  for (const entry of readdirSync(pnpmDir)) {
    if (entry === prefix || entry.startsWith(prefix + '_') || entry.startsWith(prefix + '(')) {
      const candidate = path.join(pnpmDir, entry, 'node_modules', name);
      if (existsSync(path.join(candidate, 'package.json'))) return candidate;
    }
  }
  return null;
}
function licenseOf(pkg) {
  if (!pkg) return 'UNKNOWN';
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license && pkg.license.type) return pkg.license.type;
  if (Array.isArray(pkg.licenses) && pkg.licenses.length) return pkg.licenses.map((l) => (typeof l === 'string' ? l : (l.type || 'UNKNOWN'))).join(' OR ');
  return 'UNKNOWN';
}
const packages = collect().sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
const licenseDir = path.join(REPO_ROOT, 'licenses', 'third-party');
mkdirSync(licenseDir, { recursive: true });
const components = [];
const rows = [];
for (const p of packages) {
  const dir = pkgDir(p.name, p.version);
  let pj = null;
  if (dir) { try { pj = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch (err) { pj = null; } }
  const lic = licenseOf(pj);
  const spdx = SPDX[lic] || null;
  components.push({ type: 'library', name: p.name, version: p.version, purl: 'pkg:npm/' + p.name.replace('@', '%40') + '@' + p.version, licenses: [spdx ? { license: { id: spdx } } : { license: { name: lic } }] });
  const row = { name: p.name, version: p.version, license: lic, hasCopy: false, copy: '' };
  if (dir) {
    const files = readdirSync(dir).filter((f) => /^(license|licence|copying)(\.|$)/i.test(f) && statSync(path.join(dir, f)).isFile());
    for (const f of files.slice(0, 1)) {
      const safe = (p.name.replace(/[@/]/g, '_') + '-' + p.version + '-' + f).replace(/[^A-Za-z0-9._-]/g, '_');
      copyFileSync(path.join(dir, f), path.join(licenseDir, safe));
      row.hasCopy = true; row.copy = 'third-party/' + safe;
    }
  }
  rows.push(row);
}
const rootPkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
const bom = {
  bomFormat: 'CycloneDX', specVersion: '1.5', version: 1,
  metadata: { timestamp: '2026-12-28T00:00:00Z', tools: [{ vendor: 'yanan-bundle', name: 'gen-sbom.mjs', version: '1.0.0' }], component: { type: 'application', name: rootPkg.name, version: rootPkg.version, licenses: [{ license: { id: 'MIT' } }] } },
  components: components
};
writeFileSync(path.join(REPO_ROOT, 'licenses', 'sbom.cdx.json'), JSON.stringify(bom, null, 2) + '\n');
const out = [];
out.push('# Third-Party Notices / 第三方依赖声明');
out.push('');
out.push('本题目包的第三方组件全部来自公开 npm 包，用于前端构建、类型检查与浏览器验收；不含外链字体、图片、CDN 脚本或商业素材。许可文本副本位于 `licenses/third-party/`，机器可读清单位于 `licenses/sbom.cdx.json`（CycloneDX 1.5）。');
out.push('');
out.push('| 包 | 版本 | 许可 | 许可原文副本 |');
out.push('| --- | --- | --- | --- |');
for (const r of rows.slice().sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))) out.push('| ' + r.name + ' | ' + r.version + ' | ' + r.license + ' | ' + (r.hasCopy ? ('`licenses/' + r.copy + '`') : '见 npm 包内许可声明') + ' |');
out.push('');
out.push('直接依赖：react、react-dom（MIT）；@types/react、@types/react-dom（MIT）；vite（MIT）；@vitejs/plugin-react（MIT）；typescript（Apache-2.0）；playwright-core（Apache-2.0）；esbuild 及其平台二进制（MIT）。所有依赖仅本地安装，不在页面中从远程加载。');
out.push('');
out.push('生成命令：`node scripts/gen-sbom.mjs`；生成日期：2026-12-28。');
out.push('');
writeFileSync(path.join(REPO_ROOT, 'licenses', 'THIRD-PARTY-NOTICES.md'), out.join('\n'));
log('SBOM_OK components=' + components.length + ' licenseCopies=' + rows.filter((r) => r.hasCopy).length);
