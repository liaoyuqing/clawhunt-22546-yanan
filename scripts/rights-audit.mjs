#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, log } from './lib.mjs';
const problems = [];
const lines = [];
const out = (l) => { lines.push(l); log(l); };
out('rights:audit command: pnpm rights:audit (node scripts/rights-audit.mjs)');
out('started ' + new Date().toISOString());
const requiredFiles = ['licenses/register.csv', 'licenses/ORIGINALITY.md', 'licenses/LICENSE-CODE-MIT.txt', 'licenses/LICENSE-TASK-CC-BY-4.0.txt', 'licenses/THIRD-PARTY-NOTICES.md', 'licenses/sbom.cdx.json', 'licenses/third-party'];
for (const rel of requiredFiles) { if (!existsSync(path.join(REPO_ROOT, rel))) problems.push('missing ' + rel); }
function parseCsv(text) {
  const rows = []; let row = []; let field = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) { if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false; } else field += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); field = ''; if (row.some((x) => x.length)) rows.push(row); row = []; }
    else if (ch !== '\r') field += ch;
  }
  if (field.length || row.length) { row.push(field); if (row.some((x) => x.length)) rows.push(row); }
  return rows;
}
const csv = parseCsv(readFileSync(path.join(REPO_ROOT, 'licenses', 'register.csv'), 'utf8'));
const header = csv.shift() || [];
const need = ['asset_id', 'asset_name', 'path_or_scope', 'kind', 'author', 'created_date', 'origin', 'license', 'ai_training', 'derivative_allowed', 'redistribution'];
for (const col of need) if (!header.includes(col)) problems.push('register.csv missing column ' + col);
out('REGISTER rows=' + csv.length + ' columns=' + header.length);
if (csv.length < 10) problems.push('register rows < 10');
let syntheticOk = 0;
for (const row of csv) {
  const rec = Object.fromEntries(header.map((h, i) => [h, row[i] || '']));
  if (rec.ai_training !== 'yes' || rec.derivative_allowed !== 'yes' || rec.redistribution !== 'yes') problems.push('row ' + rec.asset_id + ' lacks AI/derivative/redistribution permission');
  else syntheticOk += 1;
}
out('REGISTER permissions ok rows=' + syntheticOk + '/' + csv.length);
let sbom = null;
try { sbom = JSON.parse(readFileSync(path.join(REPO_ROOT, 'licenses', 'sbom.cdx.json'), 'utf8')); } catch (err) { problems.push('SBOM JSON parse failed'); }
if (!sbom || sbom.bomFormat !== 'CycloneDX') problems.push('SBOM not CycloneDX');
const comps = sbom && Array.isArray(sbom.components) ? sbom.components : [];
out('SBOM components=' + comps.length);
if (comps.length < 30) problems.push('SBOM components too few: ' + comps.length);
const badComps = comps.filter((c) => !c.name || !c.version || !Array.isArray(c.licenses) || c.licenses.length === 0);
if (badComps.length) problems.push('SBOM components missing license/version: ' + badComps.length);
const thirdParty = readdirSync(path.join(REPO_ROOT, 'licenses', 'third-party'));
out('THIRD_PARTY_LICENSE_COPIES files=' + thirdParty.length);
if (thirdParty.length < 10) problems.push('third-party license copies too few');
const notices = readFileSync(path.join(REPO_ROOT, 'licenses', 'THIRD-PARTY-NOTICES.md'), 'utf8');
for (const direct of ['react', 'react-dom', 'vite', '@vitejs/plugin-react', 'typescript', 'playwright-core']) if (!notices.includes(direct)) problems.push('notices missing direct dependency ' + direct);
const orig = readFileSync(path.join(REPO_ROOT, 'licenses', 'ORIGINALITY.md'), 'utf8');
for (const kw of ['AI 模型训练', '评测', '改写加工', '再分发', '虚构', '合成']) if (!orig.includes(kw)) problems.push('ORIGINALITY missing keyword ' + kw);
// external asset scan in web sources
const webRoots = [path.join(REPO_ROOT, 'starter', 'app', 'web'), path.join(REPO_ROOT, 'gold', 'shared', 'overlay', 'app', 'web')];
let externalHits = []; let fileCount = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) { if (name !== 'dist' && name !== 'node_modules') walk(full); continue; }
    if (!/\.(html|tsx?|css|svg|webmanifest|js)$/.test(name)) continue;
    fileCount += 1;
    const text = readFileSync(full, 'utf8');
    const urls = text.match(/https?:\/\/[^\s"')<>]+/g) || [];
    for (const u of urls) { if (!/^https?:\/\/www\.w3\.org\//.test(u)) externalHits.push(path.relative(REPO_ROOT, full) + ' -> ' + u); }
    if (/@import\s+url\(|fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr|unpkg\.com|cdnjs\./i.test(text)) externalHits.push(path.relative(REPO_ROOT, full) + ' -> external font/CDN reference');
  }
}
for (const root of webRoots) if (existsSync(root)) walk(root);
out('WEB_ASSET_SCAN files=' + fileCount + ' externalHits=' + externalHits.length);
if (externalHits.length) problems.push('external assets: ' + externalHits.slice(0, 5).join(' | '));
const seed = JSON.parse(readFileSync(path.join(REPO_ROOT, 'starter', 'app', 'seed', 'default.json'), 'utf8'));
const zones = seed.stations.reduce((n, s) => n + s.zones.length, 0);
const capacity = seed.stations.reduce((n, s) => n + s.zones.reduce((m, z) => m + z.capacity, 0), 0);
out('SEED stations=' + seed.stations.length + ' zones=' + zones + ' capacity=' + capacity + ' staff=' + seed.staff.length);
if (seed.stations.length !== 6 || zones !== 18 || capacity !== 240) problems.push('default seed shape mismatch');
const textFiles = [path.join(REPO_ROOT, 'case', 'TASK.md'), path.join(REPO_ROOT, 'case', 'SEED.md'), path.join(REPO_ROOT, 'licenses', 'register.csv')];
for (const f of textFiles) { const t = readFileSync(f, 'utf8'); if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t)) problems.push('possible email in ' + path.relative(REPO_ROOT, f)); }
out(problems.length ? 'PROBLEMS ' + problems.join(' | ') : 'PROBLEMS none');
mkdirSync(path.join(REPO_ROOT, 'evidence'), { recursive: true });
if (problems.length) { out('RIGHTS_FAIL'); writeFileSync(path.join(REPO_ROOT, 'evidence', 'AC5_rights.txt'), lines.join('\n') + '\n'); process.exit(1); }
out('RIGHTS_CLEAR');
writeFileSync(path.join(REPO_ROOT, 'evidence', 'AC5_rights.txt'), lines.join('\n') + '\n');
