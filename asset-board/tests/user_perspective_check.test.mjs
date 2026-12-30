// tests/user_perspective_check.test.mjs — 会话 BM（AB-PLAN-81 / AB-REQ-85 / A187）：用户原始需求 R1–R10 活界面终检（只读）
// 端口 5235（只读预留，不启服务）。
// 只读：reports/用户视角终检-2026-12-30.md、源码 navigation.js/router.js/views/*.vue/components/*.vue。
// 不臆造活界面结果：5280 探测不可达时仅核对源码就绪态，活界面渲染待 C/BH 重启复验。
// 用法：node asset-board/tests/user_perspective_check.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const PORT = Number(process.env.BM_PORT || 5235);
const REPORT = path.join(WORKSPACE, 'reports', '用户视角终检-2026-12-30.md');

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' :: ' + detail : '')); }
}
const read = (rel) => fs.existsSync(path.join(WORKSPACE, rel)) ? fs.readFileSync(path.join(WORKSPACE, rel), 'utf8') : '';
const report = read('reports/用户视角终检-2026-12-30.md');
const nav = read('asset-board/web/src/navigation.js');
const router = read('asset-board/web/src/router.js');
const itemList = read('asset-board/web/src/views/ItemList.vue');
const questBoard = read('asset-board/web/src/views/QuestBoard.vue');
const mapList = read('asset-board/web/src/views/MapList.vue');
const publish = read('asset-board/web/src/views/Publish.vue');
const exists = (rel) => fs.existsSync(path.join(WORKSPACE, rel));

// 0. 报告存在
ok('报告文件存在且非空', report.length > 0);

// R1 去原版/非原版菜单
ok('R1 navigation fixed 9 项且含 items/monsters', /fixed:\s*\[[^\]]*overview[^\]]*items[^\]]*monsters[^\]]*\]/.test(nav));
ok('R1 navigation 无「原版」一级入口（fixed 数组不含 original）', !/fixed:\s*\[[^\]]*original/.test(nav));
ok('R1 router 旧 /original-items /original-monsters 重定向', /\/original-items/.test(router) && /\/original-monsters/.test(router));

// R2 道具语义细化
ok('R2 ItemList 二级分类 tab', /二级分类/.test(itemList));
ok('R2 router /sets 套装综合视图', /path:\s*'\/sets'/.test(router));

// R3 卡片形式
ok('R3 ItemList 卡片视图 radio', /label="card"/.test(itemList) || /卡片/.test(itemList));

// R4 大弹窗
ok('R4 ItemList 接入 DetailDialog', /DetailDialog/.test(itemList));

// R5 图标/八面图/角色模型
ok('R5 ItemList 缺图占位计数', /missing_image/.test(itemList));
ok('R5 PlayerPreview.vue 未挂载（缺失）', !exists('asset-board/web/src/components/PlayerPreview.vue'));
ok('R5 PlayerBoard.vue 未挂载（缺失）', !exists('asset-board/web/src/views/PlayerBoard.vue'));

// R6 地图缩略图 + 怪物分布
ok('R6 MapList 怪物分布摘要（spawn_regions）', /spawn_regions/.test(mapList) || /怪物分布/.test(mapList) || /怪种/.test(mapList));
ok('R6 MapThumb.vue 未挂载（缺失，真缩略图属 P2）', !exists('asset-board/web/src/components/MapThumb.vue'));

// R7 任务台词/NPC/连线图/新增任务
ok('R7 QuestBoard 连线图 radio', /连线图/.test(questBoard));
ok('R7 QuestBoard 新增任务', /新增任务/.test(questBoard));
ok('R7 QuestBoard 三段台词', /接取台词/.test(questBoard) && /进行中台词/.test(questBoard) && /完成台词/.test(questBoard));
ok('R7 QuestBoard NPC 引用', /NPC 引用/.test(questBoard) || /giver_npc/.test(questBoard));

// R8 9 固定一级
ok('R8 navigation fixed 恰好 9 项', (nav.match(/fixed:\s*\[([^\]]*)\]/) || [,''])[1].split(',').filter((s) => s.trim()).length === 9);

// R9 保留既有能力（系统页全存在）
const sysPages = ['Publish', 'ImportBackup', 'Saves', 'Gm', 'Validate', 'Prob', 'Configs', 'Categories', 'Logs'];
ok('R9 9 个系统页全存在', sysPages.every((p) => exists('asset-board/web/src/views/' + p + '.vue')));

// R10 两步发布 + 格式指纹
ok('R10 Publish diff 二次确认', /diff/.test(publish) && /total_changes/.test(publish));
ok('R10 Publish 格式指纹提示', /FINGERPRINT_NOTE|指纹/.test(publish));

// 报告逐条含 R1–R10 结论词
for (const r of ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10']) {
  ok('报告含 ' + r + ' 结论', report.includes(r));
}
ok('报告如实记录 5280 不可达', /5280/.test(report) && /不可达|未重启/.test(report));
ok('报告未挂载项不写通过', /未挂载/.test(report));

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
if (fail > 0) { console.log('失败项：\n  ' + failures.join('\n  ')); process.exit(1); }
process.exit(0);
