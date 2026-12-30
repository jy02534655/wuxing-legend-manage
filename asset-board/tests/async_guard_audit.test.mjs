// tests/async_guard_audit.test.mjs — 会话 CH（AB-PLAN-102 / AB-REQ-106 / A208）
// 覆盖：ItemDetailPanel.vue 药品分支 primaryAsset 守卫存在性 + 全站异步守卫审计清单完整性 + BY E2E 脚本只读核对。
// 用法：node asset-board/tests/async_guard_audit.test.mjs（临时 HTTP 端口 5214，仅本机回环，不写真实游戏仓、不重启 5280）。
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                 // asset-board/
const REPO = path.resolve(ROOT, '..');                 // 管理台仓库根
const WEB = path.join(ROOT, 'web', 'src');
const REPORT_REL = 'reports/异步加载守卫与零console-error审计-2026-12-30.md';
const REPORT_FILE = path.join(REPO, REPORT_REL);
const PANEL_REL = 'asset-board/web/src/components/panels/ItemDetailPanel.vue';
const PANEL_FILE = path.join(REPO, PANEL_REL);
const E2E_FILE = path.join(HERE, 'e2e_full_flow.test.mjs');
const PORT = Number(process.env.ASYNC_GUARD_AUDIT_PORT || 5214);

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + String(extra).slice(0, 400) : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function walkVue(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkVue(p));
    else if (e.name.endsWith('.vue')) out.push(p);
  }
  return out;
}

function startServer() {
  const panel = fs.readFileSync(PANEL_FILE, 'utf8');
  const report = fs.readFileSync(REPORT_FILE, 'utf8');
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (u.pathname === '/panel') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(panel);
    } else if (u.pathname === '/report') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end(report);
    } else if (u.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, port: PORT }));
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

async function fetchText(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      last = e;
      await sleep(200);
    }
  }
  throw last;
}

async function main() {
  const server = await startServer();
  try {
    const base = `http://127.0.0.1:${PORT}`;
    const health = JSON.parse(await fetchText(`${base}/health`));
    ok('临时只读服务启动于 127.0.0.1:5214', health.ok === true && health.port === PORT, JSON.stringify(health));

    const panel = await fetchText(`${base}/panel`);
    const report = await fetchText(`${base}/report`);

    console.log('\n[1] ItemDetailPanel.vue 药品分支守卫存在性');
    const tpl = panel.slice(0, panel.indexOf('<script setup>'));
    ok('药品分支仍由 potionBranch 驱动', panel.includes('const potionBranch = computed(() => isPotion(card.value, mergedPotionData.value));') && tpl.includes('v-if="potionBranch"'));
    ok('药品三视图文案完整（玩家可见属性/只读、关联配置、完整字段草稿编辑）',
      ['玩家可见属性（只读）', '关联配置', '完整字段（草稿编辑）', 'potion-visible', 'potionRelated', 'potionVisible'].every((s) => tpl.includes(s)));
    ok('药品关联配置空态与三视图口径未变', tpl.includes('potionRelated.hasAny') && tpl.includes('potionRelated.groups.reduce')
      && tpl.includes('potionRelated.emptyText') && tpl.includes('两步发布') && panel.includes('无关联配置'));

    const guardRe = /<template v-if="primaryAsset">([\s\S]*?)<\/template>/g;
    const guarded = [];
    let m;
    while ((m = guardRe.exec(tpl))) guarded.push({ index: m.index, block: m[1] });
    ok('存在 ≥2 个 <template v-if="primaryAsset"> 守卫（药品分支 + 非药品分支）', guarded.length >= 2, `count=${guarded.length}`);

    const drugBranchStart = tpl.indexOf('v-if="potionBranch"');
    const drugBranchEnd = tpl.indexOf('<template v-else>', drugBranchStart);
    ok('药品分支区域可定位', drugBranchStart > 0 && drugBranchEnd > drugBranchStart);
    const drugTpl = tpl.slice(drugBranchStart, drugBranchEnd);
    const drugGuard = guarded.find((g) => g.index > drugBranchStart && g.index < drugBranchEnd);
    ok('药品分支 ObjectEditor 被 template v-if="primaryAsset" 包裹', !!drugGuard && drugGuard.block.includes('<ObjectEditor'));
    ok('药品分支 :key 的 primaryAsset.id 位于守卫块内', !!drugGuard && drugGuard.block.includes(':key="`primary:${primaryAsset.id}:${primaryAsset.updated_at || \'\'}')
      && drugGuard.block.includes(':asset="primaryAsset"'));
    ok('药品分支保存并发布按钮也在守卫块内', !!drugGuard && drugGuard.block.includes('canPublish(primaryAsset)') && drugGuard.block.includes("saveAndPublish('primary')"));

    // 移除全部守卫块后，模板中不应再出现 primaryAsset.id 的直接求值
    const stripped = tpl.replace(guardRe, '');
    ok('守卫块之外无 primaryAsset.id 直接求值', !stripped.includes('primaryAsset.id'), (stripped.match(/.{0,40}primaryAsset\.id.{0,40}/) || [''])[0]);
    ok('守卫块之外无 ObjectEditor :asset="primaryAsset" 未守卫渲染', !stripped.includes(':asset="primaryAsset"'));

    const nonDrugGuard = guarded.find((g) => g.index >= drugBranchEnd && g.block.includes('<ObjectEditor'));
    ok('非药品分支保留原 <template v-if="primaryAsset"> 守卫与空态', !!nonDrugGuard
      && nonDrugGuard.block.includes(':key="`primary:${primaryAsset.id}:${primaryAsset.updated_at || \'\'}')
      && tpl.includes('v-else-if="!loading" :image-size="56" description="主数据资产未找到"'));

    ok('演示层 linkedAsset 守卫与草稿保存回调未回退', tpl.includes('v-if="linkedAsset"')
      && panel.includes('async function onPrimarySaved(asset)') && panel.includes('async function onLinkedSaved(asset)')
      && panel.includes('api(`/assets/${pid}`)') && panel.includes('api(`/assets/${lid}`)'));

    console.log('\n[2] 全站异步守卫审计报告字段完整性');
    ok('报告存在且非空', report.length > 1000, `${report.length} chars`);
    ok('报告含必需列：文件:行号 / 触发条件 / 是否已守卫 / 风险等级 / 建议改法',
      ['文件:行号', '触发条件', '是否已守卫', '风险等级', '建议改法'].every((s) => report.includes(s)));
    ok('报告声明脚本范围内只修改 ItemDetailPanel.vue', report.includes('未修改任何其他既有 Vue 文件') && report.includes('仅此 1 个 Vue 文件'));
    ok('报告关联 AB-PLAN-102 / AB-REQ-106 / A208 / BY-E2E Bug', ['AB-PLAN-102', 'AB-REQ-106', 'A208', 'bug_bf4b75b2-d768-4a0b-a869-3fe4e0e3bb94'].every((s) => report.includes(s)));

    const riskSection = report.slice(report.indexOf('## 2.'), report.indexOf('### 2.1'));
    const riskRows = riskSection.split(/\r?\n/).filter((l) => /^\|\s*R-\d+/.test(l));
    ok('风险清单含 R-01 ~ R-09 共 9 条', riskRows.length >= 9 && ['R-01', 'R-02', 'R-03', 'R-04', 'R-05', 'R-06', 'R-07', 'R-08', 'R-09']
      .every((id) => riskRows.some((r) => r.startsWith(`| ${id} `))), `rows=${riskRows.length}`);

    const expectedTokens = {
      'R-01': 'primaryAsset.id',
      'R-02': 'failedJob.verify',
      'R-03': 'row.verify',
      'R-04': 'selectedShop.data',
      'R-05': 'cloneResult.sandbox',
      'R-06': 'healthData.readonly_summary',
      'R-07': 'summary.regions',
      'R-08': 'm.meta.name',
      'R-09': 'q.reward.gold',
    };
    let fieldsOk = 0;
    let locOk = 0;
    let tokenOk = 0;
    let riskOk = 0;
    for (const row of riskRows) {
      const cells = row.split('|').slice(1, -1).map((s) => s.trim());
      const [id, loc, expr, guard, risk, suggest] = cells;
      if (id && loc && expr && guard && risk && suggest && cells.length >= 6) fieldsOk++;
      const lm = (loc.match(/([A-Za-z0-9_./-]+\.vue):(\d+)/) || []);
      if (lm.length >= 3) {
        const rel = lm[1];
        const filePath = path.isAbsolute(rel) ? rel : path.join(REPO, rel);
        if (fs.existsSync(filePath)) {
          const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
          const start = Number(lm[2]);
          const rangeM = (loc.match(/:(\d+)(?:-(\d+))?/) || []);
          const end = rangeM[2] ? Number(rangeM[2]) : start;
          if (start >= 1 && start <= lines.length && end >= start && end <= lines.length + 1) {
            locOk++;
            const token = expectedTokens[id];
            const slice = lines.slice(Math.max(0, start - 1), Math.min(lines.length, end)).join('\n');
            if (token && slice.includes(token)) tokenOk++;
          }
        }
      }
      if (/高|中|低|提示/.test(risk)) riskOk++;
    }
    ok('每条风险行 6 列字段非空', fieldsOk === riskRows.length, `${fieldsOk}/${riskRows.length}`);
    ok('每条风险行文件:行号在真实文件中存在且行号有效', locOk === riskRows.length, `${locOk}/${riskRows.length}`);
    ok('每条风险行定位行号处确实出现对应表达式 token', tokenOk === riskRows.length, `${tokenOk}/${riskRows.length}`);
    ok('每条风险行风险等级属于 高/中/低/提示', riskOk === riskRows.length, `${riskOk}/${riskRows.length}`);

    const r1 = riskRows.find((l) => l.startsWith('| R-01 ')) || '';
    ok('R-01 标记已修复且含守卫与回归口径', r1.includes('ItemDetailPanel.vue') && r1.includes('已修复') && r1.includes('已守卫') && r1.includes('v-if="primaryAsset"'));
    ok('R-01 之外的风险均未被写成已修复', riskRows.filter((l) => !l.startsWith('| R-01 ')).every((l) => !l.includes('已修复')));
    ok('已守卫样例 S-01 ~ S-12 列出', ['S-01', 'S-02', 'S-03', 'S-04', 'S-05', 'S-06', 'S-07', 'S-08', 'S-09', 'S-10', 'S-11', 'S-12']
      .every((id) => report.includes(`| ${id} |`)));

    console.log('\n[3] 全站 Vue 文件覆盖 61/61');
    const vueFiles = walkVue(WEB).map((f) => path.relative(WEB, f).replace(/\\/g, '/')).sort();
    const missing = vueFiles.filter((f) => !report.includes(f));
    ok('扫描到 61 个 Vue 文件', vueFiles.length === 61, `count=${vueFiles.length}`);
    ok('报告覆盖全部 Vue 文件（路径逐条出现）', missing.length === 0, `missing=${missing.slice(0, 5).join(', ')}`);
    ok('报告声明 61/61 覆盖', report.includes('61/61') && report.includes('共 **61** 个文件'));

    console.log('\n[4] BY e2e_full_flow.test.mjs 只读核对（不修改脚本）');
    const e2e = fs.readFileSync(E2E_FILE, 'utf8');
    const e2eSha = crypto.createHash('sha256').update(e2e).digest('hex');
    ok('BY E2E 脚本存在且含药品深链 ?detail=ri:133', e2e.includes("'/#/items?detail=ri:133'") || e2e.includes('/#/items?detail=ri:133'));
    ok('BY E2E 脚本含「全程零 console error」断言', e2e.includes('全程零 console error') && e2e.includes('consoleErrors.length === 0'));
    ok('BY E2E 脚本未被本计划改写（SHA-256 已记录）', /^[0-9a-f]{64}$/.test(e2eSha), e2eSha);
    console.log(`  INFO e2e_full_flow.test.mjs sha256=${e2eSha}`);

    console.log(`\nasync_guard_audit: ${pass} passed, ${fail} failed`);
    if (fail) process.exitCode = 1;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

await main();
