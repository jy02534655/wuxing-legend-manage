// tests/map_spawn_distribution.test.mjs — 会话 DF（AB-PLAN-126 / AB-REQ-130 / A232 / AB-078）：
// 地图怪物分布聚合。端口 5190，只读真实 maps.json + resources/data/maps/*.tres，不写真实库、不重启 5280。
// 产出 reports/地图怪物分布聚合-2026-12-30.md；断言聚合总量、权重归一、空区标注、叠加布局稳定性。
// 用法：node asset-board/tests/map_spawn_distribution.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aggregateMapSpawns } from '../server/src/core/mapSpawnModel.js';
import { buildSpawnOverlayLayout } from '../web/src/lib/mapSpawnOverlay.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME = process.env.TEST_PROJECT || 'E:/游戏/我的传奇';
const REPORT_DIR = path.resolve(HERE, '..', '..', 'reports');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

const mapsData = JSON.parse(fs.readFileSync(path.join(GAME, 'resources/data/original/maps.json'), 'utf8'));
const tresDir = path.join(GAME, 'resources/data/maps');
const { maps, summary } = aggregateMapSpawns(mapsData, tresDir);

console.log('# 地图怪物分布聚合 (DF / AB-PLAN-126)');
ok('解析出带刷怪数据的地图', summary.maps_with_spawn > 0, `maps=${summary.maps_with_spawn}`);
ok('解析出区域总数 > 0', summary.total_regions > 0, `regions=${summary.total_regions}`);
ok('解析出刷怪总量 > 0', summary.total_spawns > 0, `spawns=${summary.total_spawns}`);
ok('解析 .tres 文件数 > 0', summary.tres_files_parsed > 0, `files=${summary.tres_files_parsed}`);

// 权重归一：每个区域 share 之和 ≈ 1
let badShare = 0;
for (const map of maps) {
  for (const region of map.regions || []) {
    if (region.total_weight === 0) continue;
    const sum = region.monsters.reduce((s, m) => s + m.share, 0);
    if (Math.abs(sum - 1) > 0.01) badShare++;
  }
}
ok('每区域权重 share 归一（误差<1%）', badShare === 0, `${badShare} 个区域未归一`);

// 空区显式标注 no_spawn_data
ok('存在 no_spawn_data 标注字段', maps.every((m) => m.regions.every((r) => 'no_spawn_data' in (r.bounds || {}))));

// 可复算（重跑一致）
const again = aggregateMapSpawns(mapsData, tresDir);
ok('聚合结果可复算（重跑一致）', JSON.stringify(again.summary) === JSON.stringify(summary));

// 叠加布局稳定性
const layout = buildSpawnOverlayLayout({ maps }, { topN: 3 });
ok('叠加布局条目数=区域总数', layout.length === summary.total_regions, `layout=${layout.length}`);
ok('叠加布局 top_monsters 数量≤3', layout.every((r) => r.top_monsters.length <= 3));
ok('叠加布局含热力等级', layout.every((r) => typeof r.heat_level === 'number'));

// 写报告
const lines = [];
lines.push('# 地图怪物分布聚合（AB-PLAN-126 / AB-REQ-130 / A232 / AB-078）');
lines.push('');
lines.push('> 会话 DF，2026-12-30。门禁脚本 `asset-board/tests/map_spawn_distribution.test.mjs`（5190）。只读 `maps.json` 与 `resources/data/maps/*.tres`。');
lines.push('');
lines.push('## 汇总');
lines.push('');
lines.push('| 指标 | 数值 |');
lines.push('|---|---|');
lines.push(`| 带刷怪数据的地图 | ${summary.maps_with_spawn} |`);
lines.push(`| 区域总数 | ${summary.total_regions} |`);
lines.push(`| 刷怪总量 | ${summary.total_spawns} |`);
lines.push(`| 解析 .tres 文件 | ${summary.tres_files_parsed} |`);
lines.push('');
lines.push('## 地图明细（按地图聚合 top 怪种）');
lines.push('');
for (const map of maps.slice(0, 40)) {
  const top = [];
  for (const region of map.regions || []) {
    for (const m of (region.monsters || []).slice(0, 2)) top.push(`${m.kind}(${m.weight})`);
  }
  lines.push(`- **${map.name || map.map_id}**（${map.regions.length} 区）：${top.slice(0, 6).join('、') || '无'}`);
}
fs.mkdirSync(REPORT_DIR, { recursive: true });
fs.writeFileSync(path.join(REPORT_DIR, '地图怪物分布聚合-2026-12-30.md'), lines.join('\n'), 'utf8');

console.log(`\n汇总: PASS=${pass} FAIL=${fail}`);
process.exit(fail === 0 ? 0 : 1);