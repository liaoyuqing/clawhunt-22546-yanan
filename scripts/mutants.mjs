#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { NODE, REPO_ROOT, log } from './lib.mjs';
const variants = [
  { id: 'm1', kind: 'mutant', base: 'b', defect: '先读后写超占（条件插入放宽为剩余≥0）', expect: ['concurrent', 'waitlist', 'fair', 'accounting', 'audit'] },
  { id: 'm2', kind: 'mutant', base: 'a', defect: '只藏入口而 API 仍超占（前端禁用提交，服务端忽略余量）', expect: ['waitlist', 'concurrent', 'fair', 'accounting', 'audit'] },
  { id: 'm3', kind: 'mutant', base: 'a', defect: '同键异载复用（幂等不再校验 action/载荷）', expect: ['idem-conflict'] },
  { id: 'm4', kind: 'mutant', base: 'a', defect: '到期不释放且候补越序（清扫为空，递补倒序）', expect: ['expiry', 'promotion', 'chaos', 'audit'] },
  { id: 'm5', kind: 'mutant', base: 'b', defect: '仅前端倒计时（服务端到期清扫为空操作）', expect: ['expiry', 'promotion'] },
  { id: 'm6', kind: 'mutant', base: 'a', defect: '重投致重复核验（核验幂等失效并重复生成访问）', expect: ['checkin'] },
  { id: 'm7', kind: 'mutant', base: 'a', defect: '离线回放覆盖取消/过期（核验不检查终态）', expect: ['checkin'] },
  { id: 'm8', kind: 'mutant', base: 'b', defect: '硬编码容量并漏写审计（容量固定 9，walkin 撤销不审计）', expect: ['fair', 'seed', 'audit'] },
  { id: 'equiv-1', kind: 'equivalent', base: 'a', defect: '等价正确实现 A：驿站 DO 配额账本 + D1 投影', expect: [] },
  { id: 'equiv-2', kind: 'equivalent', base: 'b', defect: '等价正确实现 B：D1 条件写 + 触发器 + 唯一约束 + 队列补偿', expect: [] }
];
const concurrency = 4;
const results = new Map();
async function runOne(v) {
  const jsonFile = path.join(REPO_ROOT, '.work', 'mutant-' + v.id + '.json');
  const logFile = path.join(REPO_ROOT, '.work', 'mutant-' + v.id + '.log');
  const t0 = Date.now();
  const res = await new Promise((resolve) => {
    const child = spawn(NODE, [path.join(REPO_ROOT, 'verifier', 'run.mjs'), '--target', v.id, '--api-only', '--json', jsonFile], { cwd: REPO_ROOT, env: process.env });
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { out += String(d); });
    child.on('exit', (code) => resolve({ code: code === null ? 1 : code, out: out }));
  });
  try { mkdirSync(path.dirname(logFile), { recursive: true }); writeFileSync(logFile, res.out); } catch (err) { /* ignore */ }
  let report = null;
  try { report = JSON.parse(readFileSync(jsonFile, 'utf8')); } catch (err) { report = null; }
  const api = report && report.api ? report.api : { total: 0, passed: 0, failed: 0, results: [] };
  const failureNames = (api.results || []).filter((r) => !r.ok).map((r) => r.name);
  const keywordHit = v.expect.some((kw) => failureNames.some((n) => n.includes(kw)));
  return { v: v, code: res.code, elapsedMs: Date.now() - t0, total: api.total, passed: api.passed, failed: api.failed, failureNames: failureNames, keywordHit: keywordHit, outputTail: res.out.slice(-1200) };
}
async function pool() {
  const queue = variants.slice();
  const workers = [];
  for (let w = 0; w < concurrency; w += 1) {
    workers.push((async () => {
      while (queue.length > 0) {
        const v = queue.shift();
        const r = await runOne(v);
        results.set(v.id, r);
        log('[mutants] ' + v.id + ' exit=' + r.code + ' apiFailed=' + r.failed + ' keywordHit=' + r.keywordHit + ' (' + r.elapsedMs + 'ms)');
      }
    })());
  }
  await Promise.all(workers);
}
async function main() {
  const started = new Date().toISOString();
  log('mutants command: pnpm mutants (node scripts/mutants.mjs) concurrency=' + concurrency);
  await pool();
  const lines = [];
  lines.push('mutants command: pnpm mutants (node scripts/mutants.mjs) concurrency=' + concurrency);
  lines.push('started ' + started + ' finished ' + new Date().toISOString());
  let killed = 0; let equivPass = 0;
  const details = [];
  for (const v of variants) {
    const r = results.get(v.id);
    if (!r) { lines.push(v.id + ' MISSING'); continue; }
    if (v.kind === 'mutant') {
      const isKilled = r.code !== 0 && r.failed > 0 && r.keywordHit;
      if (isKilled) killed += 1;
      lines.push(v.id + ' [' + v.base + '] ' + (isKilled ? 'KILLED' : 'SURVIVED') + ' exit=' + r.code + ' total=' + r.total + ' passed=' + r.passed + ' failed=' + r.failed + ' expectedKeywordHit=' + r.keywordHit);
      lines.push('  defect: ' + v.defect);
      lines.push('  failing: ' + (r.failureNames.join(', ') || '(none)'));
    } else {
      const ok = r.code === 0 && r.failed === 0 && r.total > 0;
      if (ok) equivPass += 1;
      lines.push(v.id + ' [' + v.base + '] ' + (ok ? 'PASS' : 'FAIL') + ' exit=' + r.code + ' total=' + r.total + ' passed=' + r.passed + ' failed=' + r.failed);
      lines.push('  ' + v.defect);
    }
    details.push({ id: v.id, kind: v.kind, base: v.base, defect: v.defect, exitCode: r.code, total: r.total, passed: r.passed, failed: r.failed, expectedKeywordHit: r.keywordHit, failureNames: r.failureNames, elapsedMs: r.elapsedMs });
  }
  const finalLine = 'MUTANTS_KILLED ' + killed + '/8; EQUIVALENTS_PASS ' + equivPass + '/2';
  lines.push(finalLine);
  mkdirSync(path.join(REPO_ROOT, 'evidence'), { recursive: true });
  writeFileSync(path.join(REPO_ROOT, 'evidence', 'AC4_mutants.txt'), lines.join('\n') + '\n');
  writeFileSync(path.join(REPO_ROOT, 'evidence', 'AC4_mutants.json'), JSON.stringify({ started: started, finished: new Date().toISOString(), killed: killed, equivalentsPassed: equivPass, details: details }, null, 2) + '\n');
  for (const l of lines) log(l);
  process.exit(killed === 8 && equivPass === 2 ? 0 : 1);
}
main().catch((err) => { process.stderr.write('mutants failed: ' + (err && err.stack ? err.stack : err) + '\n'); process.exit(1); });
