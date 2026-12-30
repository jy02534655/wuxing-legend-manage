// tests/npc_dialogue.test.mjs — AB-PLAN-16 契约用例：NPC 条件台词子表（dialogue_entries）
// 独立用例文件：不与 run_all.mjs（多会话热点）冲突。
// 用法：node asset-board/tests/npc_dialogue.test.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TEST_PORT || 5395);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assetboard-npcdlg-'));
const PROJECT_PATH = path.join(DATA_DIR, 'proj');

const NPCS_REL = 'resources/data/npcs/npcs.json';
const NPCS_ABS = path.join(PROJECT_PATH, NPCS_REL);
const QUESTS_ABS = path.join(PROJECT_PATH, 'resources/data/quests/quests.json');

const ORIG_NPCS = {
  schema_version: 1,
  entries: [
    {
      npc_id: 'npc_test_1', display_name: '测试NPC一', map_id: 'town', grid: [1, 2], facing: 'south', category: 0,
      services: [{ type: 'teleport', profile_id: 'region' }], interact_hint: 'E 对话',
      default_dialog_text: '你好。', dialog_lines: ['你好。', '今天天气不错。'],
    },
    {
      npc_id: 'npc_test_2', display_name: '测试NPC二', map_id: 'town', grid: [3, 4], facing: 'east', category: 1,
      services: [], interact_hint: 'E 对话',
      default_dialog_text: '欢迎。', dialog_lines: ['欢迎。', '需要帮忙吗？'],
    },
  ],
};
const ORIG_QUESTS = {
  schema_version: 1,
  entries: [
    { quest_id: 'q_test_1', title_key: '测试任务一', quest_type: 'main', chapter: 1, giver_npc: 'npc_test_1', turn_in_npc: 'npc_test_1', min_level: 1, objectives: [], rewards: { gold: 10, xp: 5, items: [] }, prerequisites: [] },
    { quest_id: 'q_test_2', title_key: '测试任务二', quest_type: 'side', chapter: 1, giver_npc: 'npc_test_2', turn_in_npc: 'npc_test_2', min_level: 2, objectives: [], rewards: { gold: 20, xp: 10, items: [] }, prerequisites: [] },
  ],
};

fs.mkdirSync(path.dirname(NPCS_ABS), { recursive: true });
fs.mkdirSync(path.dirname(QUESTS_ABS), { recursive: true });
const NPCS_TEXT_BEFORE = JSON.stringify(ORIG_NPCS, null, 2) + '\n';
fs.writeFileSync(NPCS_ABS, NPCS_TEXT_BEFORE, 'utf8');
fs.writeFileSync(QUESTS_ABS, JSON.stringify(ORIG_QUESTS, null, 2) + '\n', 'utf8');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const j = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch { data = { success: false, raw: await r.text().catch(() => '') }; }
  return { status: r.status, ...data };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 前端纯逻辑（web/src/lib/dialogueEntries.js）与格式化工具直接 import 真实代码
  const webLib = await import(pathToFileURL(path.join(ROOT, 'web/src/lib/dialogueEntries.js')).href);
  const { detectFingerprint } = await import(pathToFileURL(path.join(ROOT, 'server/src/core/formatFingerprint.js')).href);

  const srv = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT), ASSETBOARD_DATA_DIR: DATA_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', (d) => { srvLog += d; });
  srv.stderr.on('data', (d) => { srvLog += d; });

  try {
    let health = null;
    for (let i = 0; i < 40; i++) {
      try { health = await j('GET', '/api/health'); break; } catch { await sleep(250); }
    }
    ok('服务已启动', health && health.success === true, srvLog.slice(0, 200));
    if (!health) throw new Error('服务未启动');

    const reg = await j('POST', '/api/projects', { name: 'NPC 条件台词测试项目', path: PROJECT_PATH });
    ok('项目登记成功', reg.success === true, JSON.stringify(reg).slice(0, 200));
    const pid = reg.data.id;
    const imp = await j('POST', `/api/projects/${pid}/import`, { categories: ['npc', 'quest'] });
    ok('导入 npc/quest 夹具成功', imp.success === true && imp.data.errors.length === 0, JSON.stringify(imp).slice(0, 300));

    // ── TC-16-01：schema / editor / 子表读写 ──
    const npcCat = (await j('GET', '/api/categories/npc')).data;
    const dlgField = (npcCat.schema || []).find((f) => f.key === 'dialogue_entries');
    ok('TC-16-01 npc schema 含 dialogue_entries（array / 交互组 / 非必填 / widget）',
      !!dlgField && dlgField.type === 'array' && dlgField.group === '交互' && dlgField.required === false && dlgField.widget === 'dialogue_entries' && dlgField.label === '条件台词',
      JSON.stringify(dlgField));

    const npcEditor = (await j('GET', '/api/categories/npc/editor')).data;
    const flatEd = (npcEditor.groups || []).flatMap((g) => g.fields);
    ok('TC-16-01 通用编辑器暴露 dialogue_entries 且仍 mapped=false',
      npcEditor.mapped === false && flatEd.some((f) => f.key === 'dialogue_entries' && f.widget === 'dialogue_entries' && !!f.label),
      JSON.stringify(flatEd.find((f) => f.key === 'dialogue_entries')));

    const npcList = (await j('GET', '/api/assets?category=npc')).data.items;
    const npc1 = npcList.find((a) => a.biz_key === 'npc_test_1');
    const npc2 = npcList.find((a) => a.biz_key === 'npc_test_2');
    const questList = (await j('GET', '/api/assets?category=quest')).data.items;
    const q1 = questList.find((a) => a.biz_key === 'q_test_1');
    const q2 = questList.find((a) => a.biz_key === 'q_test_2');
    ok('TC-16-01 夹具资产齐全', !!npc1 && !!npc2 && !!q1 && !!q2);

    const detail1 = (await j('GET', `/api/assets/${npc1.id}`)).data;
    ok('TC-16-01 导入后 NPC 原有数据不被改写（无 dialogue_entries）', detail1.data.dialogue_entries === undefined && eq(detail1.data, ORIG_NPCS.entries[0]), JSON.stringify(detail1.data).slice(0, 200));

    const validEntries = [
      { id: 'active_hint', priority: 10, text: '勇者，任务进行中，去城外看看吧。', conditions: { min_level: 3, quest_id: 'q_test_1', quest_status: 'active', flags_all: ['flag_a', 'flag_b'], flags_none: ['flag_c'] } },
      { priority: 1, text: '任务完成了吗？', conditions: { quest_id: 'q_test_1', quest_status: 'completed' } },
      { priority: 0, text: '随便看看。', conditions: {} },
    ];
    const put1 = await j('PUT', `/api/assets/${npc1.id}`, { data: { ...detail1.data, dialogue_entries: validEntries } });
    ok('TC-16-01 写入合法 dialogue_entries 成功', put1.status === 200 && put1.success === true, JSON.stringify(put1).slice(0, 300));
    const detail1b = (await j('GET', `/api/assets/${npc1.id}`)).data;
    ok('TC-16-01 保存后可读回 3 条条件台词（结构原样）', eq(detail1b.data.dialogue_entries, validEntries), JSON.stringify(detail1b.data.dialogue_entries));

    // 前端纯逻辑：hydrate ↔ build 往返一致 + 行级校验
    const rows = webLib.hydrateDialogueEntries(validEntries);
    ok('TC-16-01 前端 hydrate 行数 / flags 文本化', rows.length === 3 && rows[0].flags_all === 'flag_a, flag_b' && rows[0].min_level === 3 && rows[2].min_level === null, JSON.stringify(rows[0]));
    ok('TC-16-01 前端 buildDialogueEntries 往返一致', eq(webLib.buildDialogueEntries(rows), validEntries), JSON.stringify(webLib.buildDialogueEntries(rows)));
    ok('TC-16-01 前端 validateDialogueRows 对合法行为空', webLib.validateDialogueRows(rows).length === 0);

    // ── TC-16-02：非法输入全部拒绝，且不污染已保存数据 ──
    const badCases = [
      ['非数组', 'not-an-array', 'dialogue_entries'],
      ['text 为空', [{ priority: 1, text: '   ' }], 'dialogue_entries[0].text'],
      ['priority 非整数', [{ priority: 'high', text: 'x' }], 'dialogue_entries[0].priority'],
      ['quest_status 非法', [{ priority: 1, text: 'x', conditions: { quest_id: 'q_test_1', quest_status: 'doing' } }], 'dialogue_entries[0].conditions.quest_status'],
      ['quest_status 缺 quest_id', [{ priority: 1, text: 'x', conditions: { quest_status: 'active' } }], 'dialogue_entries[0].conditions.quest_status'],
      ['min_level 负数', [{ priority: 1, text: 'x', conditions: { min_level: -1 } }], 'dialogue_entries[0].conditions.min_level'],
      ['未知条件键', [{ priority: 1, text: 'x', conditions: { bogus: 1 } }], 'dialogue_entries[0].conditions.bogus'],
      ['未知条目字段', [{ priority: 1, text: 'x', unknown: 'y' }], 'dialogue_entries[0].unknown'],
      ['flags_all 非数组', [{ priority: 1, text: 'x', conditions: { flags_all: 'flag_a' } }], 'dialogue_entries[0].conditions.flags_all'],
      ['quest_id 引用不存在', [{ priority: 1, text: 'x', conditions: { quest_id: 'q_missing' } }], 'dialogue_entries[0].conditions.quest_id'],
    ];
    for (const [label, bad, expectField] of badCases) {
      const r = await j('PUT', `/api/assets/${npc1.id}`, { data: { ...detail1b.data, dialogue_entries: bad } });
      const errs = Array.isArray(r.errors) ? r.errors : [];
      ok(`TC-16-02 拒绝：${label}（400 + 定位 ${expectField}）`,
        r.status === 400 && r.success === false && errs.some((e) => e.field === expectField),
        JSON.stringify(r).slice(0, 260));
    }
    const detail1c = (await j('GET', `/api/assets/${npc1.id}`)).data;
    ok('TC-16-02 非法写入未污染已保存数据', eq(detail1c.data.dialogue_entries, validEntries));

    // 前端行级校验同样能拦住几类错误
    const badRows = webLib.hydrateDialogueEntries([
      { priority: 1, text: '', conditions: {} },
      { priority: 1, text: 'ok', conditions: { quest_status: 'active' } },
    ]);
    ok('TC-16-02 前端行级校验报错（text 空 / quest_status 缺 quest_id）',
      webLib.validateDialogueRows(badRows).some((e) => e.field === 'dialogue_entries[0].text') &&
      webLib.validateDialogueRows(badRows).some((e) => e.field === 'dialogue_entries[1].conditions.quest_status'),
      JSON.stringify(webLib.validateDialogueRows(badRows)));

    // 校验中心兜底：直接改库构造存量非法数据 → dialogue_invalid error
    const dbPath = path.join(PROJECT_PATH, '.asset-board', 'asset-board.db');
    const rawDb = new DatabaseSync(dbPath);
    const row2 = rawDb.prepare("SELECT id, data FROM asset WHERE project_id=? AND category='npc' AND biz_key='npc_test_2'").get(pid);
    const origData2 = JSON.parse(row2.data);
    const tampered2 = { ...origData2, dialogue_entries: [{ priority: 1, text: '', conditions: { quest_id: 'q_missing' } }] };
    rawDb.prepare('UPDATE asset SET data=? WHERE id=?').run(JSON.stringify(tampered2), row2.id);
    rawDb.close();
    const valRes = await j('GET', '/api/validate?category=npc&code=dialogue_invalid');
    const vi = (valRes.data && valRes.data.issues) || [];
    ok('TC-16-02 校验中心对存量非法 dialogue_entries 报 dialogue_invalid error',
      vi.length >= 2 && vi.every((i) => i.code === 'dialogue_invalid' && i.severity === 'error') &&
      vi.some((i) => i.biz_key === 'npc_test_2' && i.field === 'dialogue_entries[0].text') &&
      vi.some((i) => i.biz_key === 'npc_test_2' && i.field === 'dialogue_entries[0].conditions.quest_id'),
      JSON.stringify(vi).slice(0, 300));
    // 还原 npc_test_2
    const rawDb2 = new DatabaseSync(dbPath);
    rawDb2.prepare('UPDATE asset SET data=? WHERE id=?').run(JSON.stringify(origData2), row2.id);
    rawDb2.close();

    // ── TC-16-03：引用图与任务联动 ──
    const q1Refs = await j('GET', `/api/assets/${q1.id}/refs`);
    const q1In = (q1Refs.data && q1Refs.data.in) || [];
    ok('TC-16-03 任务 /refs 入引用含 NPC 条件台词边（带字段路径）',
      q1In.some((r) => r.from_biz_key === 'npc_test_1' && r.relation === 'dialogue_entries.conditions.quest_id'),
      JSON.stringify(q1In).slice(0, 300));
    const npc1Out = ((await j('GET', `/api/assets/${npc1.id}/refs`)).data || {}).out || [];
    ok('TC-16-03 NPC /refs 出引用含任务 q_test_1',
      npc1Out.some((r) => r.to_biz_key === 'q_test_1' && r.relation === 'dialogue_entries.conditions.quest_id'),
      JSON.stringify(npc1Out).slice(0, 300));

    // 任务改名级联：dialogue_entries.conditions.quest_id 同步更新
    const q1Detail = (await j('GET', `/api/assets/${q1.id}`)).data;
    const renameRes = await j('PUT', `/api/assets/${q1.id}`, {
      biz_key: 'q_test_1_renamed',
      cascade: true,
      data: { ...q1Detail.data, quest_id: 'q_test_1_renamed' },
    });
    ok('TC-16-03 任务改名级联成功', renameRes.status === 200 && renameRes.success === true, JSON.stringify(renameRes).slice(0, 260));
    const afterRename = (await j('GET', `/api/assets/${npc1.id}`)).data;
    ok('TC-16-03 级联改名同步更新 dialogue_entries 里的 quest_id',
      afterRename.data.dialogue_entries[0].conditions.quest_id === 'q_test_1_renamed' &&
      afterRename.data.dialogue_entries[1].conditions.quest_id === 'q_test_1_renamed' &&
      afterRename.data.dialogue_entries[2].conditions.quest_id === undefined,
      JSON.stringify(afterRename.data.dialogue_entries).slice(0, 300));

    // 强制删除被条件台词引用的任务 → 对应条件台词引用被清理
    const detail2 = (await j('GET', `/api/assets/${npc2.id}`)).data;
    const save2 = await j('PUT', `/api/assets/${npc2.id}`, {
      data: { ...detail2.data, dialogue_entries: [{ id: 'only_q2', priority: 5, text: '去完成支线吧。', conditions: { quest_id: 'q_test_2' } }] },
    });
    ok('TC-16-03 第二个 NPC 条件台词保存成功', save2.status === 200 && save2.success === true, JSON.stringify(save2).slice(0, 240));
    const delQ2 = await j('DELETE', `/api/assets/${q2.id}?force=1`);
    ok('TC-16-03 被条件台词引用的任务被拦截/强制删除返回清理统计', delQ2.status === 200 && delQ2.success === true, JSON.stringify(delQ2).slice(0, 260));
    const afterDel2 = (await j('GET', `/api/assets/${npc2.id}`)).data;
    ok('TC-16-03 删除任务后对应条件台词引用被清理', Array.isArray(afterDel2.data.dialogue_entries) && afterDel2.data.dialogue_entries.length === 0, JSON.stringify(afterDel2.data.dialogue_entries));

    // 前端组件接线（Q5 式防呆断言）
    const catalogSrc = fs.readFileSync(path.join(ROOT, 'web/src/views/CatalogDetail.vue'), 'utf8');
    const compSrc = fs.readFileSync(path.join(ROOT, 'web/src/components/DialogueEntriesEditor.vue'), 'utf8');
    const objSrc = fs.readFileSync(path.join(ROOT, 'web/src/components/ObjectEditor.vue'), 'utf8');
    ok('TC-16-01 CatalogDetail 接入 NPC 专用条件台词子表',
      catalogSrc.includes("import DialogueEntriesEditor") && catalogSrc.includes("v-if=\"category === 'npc'\"") && catalogSrc.includes('<DialogueEntriesEditor'),
      '');
    ok('TC-16-01 子表组件调用纯逻辑与 PUT /assets/:id 保存',
      compSrc.includes('buildDialogueEntries') && compSrc.includes('validateDialogueRows') && compSrc.includes("method: 'PUT'") && compSrc.includes('/assets/${props.asset.id}'),
      '');
    ok('TC-16-01 通用编辑器跳过 dialogue_entries 避免双编辑器互相覆盖',
      objSrc.includes("f.widget === 'dialogue_entries'") && objSrc.includes('!f.widget &&'),
      '');

    // ── TC-16-04：发布写回与回滚 ──
    const fpBefore = detectFingerprint(fs.readFileSync(NPCS_ABS, 'utf8'));
    const diffRes = await j('POST', '/api/publish/diff', { asset_ids: [npc1.id] });
    const diffFiles = (diffRes.data && diffRes.data.files) || [];
    const npcFile = diffFiles.find((f) => f.path === NPCS_REL);
    ok('TC-16-04 发布 diff 识别 npcs.json 的 dialogue_entries 变化',
      !!npcFile && npcFile.changes.some((c) => c.biz_key === 'npc_test_1' && c.changes.some((ch) => ch.field === 'dialogue_entries')),
      JSON.stringify(diffFiles).slice(0, 400));

    const pubRes = await j('POST', '/api/publish', { asset_ids: [npc1.id] });
    ok('TC-16-04 发布成功并生成 publish_job', pubRes.status === 200 && pubRes.success === true && !!pubRes.data.job_id, JSON.stringify(pubRes).slice(0, 300));
    const jobId = pubRes.data && pubRes.data.job_id;

    const textAfterPub = fs.readFileSync(NPCS_ABS, 'utf8');
    const jsonAfterPub = JSON.parse(textAfterPub);
    const pubNpc1 = jsonAfterPub.entries.find((e) => e.npc_id === 'npc_test_1');
    const pubNpc2 = jsonAfterPub.entries.find((e) => e.npc_id === 'npc_test_2');
    ok('TC-16-04 写回后 npc_test_1 带 dialogue_entries 且内容正确',
      Array.isArray(pubNpc1.dialogue_entries) && pubNpc1.dialogue_entries.length === 3 &&
      pubNpc1.dialogue_entries[0].conditions.quest_id === 'q_test_1_renamed' &&
      pubNpc1.dialogue_entries[0].conditions.flags_all.join(',') === 'flag_a,flag_b',
      JSON.stringify(pubNpc1.dialogue_entries || null).slice(0, 300));
    ok('TC-16-04 同文件其余 NPC 内容不变', eq(pubNpc2, ORIG_NPCS.entries[1]), JSON.stringify(pubNpc2).slice(0, 240));
    const fpAfterPub = detectFingerprint(textAfterPub);
    ok('TC-16-04 写回保留格式指纹（2 空格 / LF / 尾换行 / 无 BOM）',
      eq(fpBefore, fpAfterPub) && fpAfterPub.indent === '  ' && fpAfterPub.eol === '\n' && fpAfterPub.trailingNewline === true && fpAfterPub.bom === false,
      JSON.stringify({ fpBefore, fpAfterPub }));

    const detail1Pub = (await j('GET', `/api/assets/${npc1.id}`)).data;
    ok('TC-16-04 发布后资产状态为 published', detail1Pub.status === 'published', detail1Pub.status);
    const driftAfter = (await j('GET', '/api/validate?category=npc&code=drift')).data;
    ok('TC-16-04 发布后 npc 分类无 drift 误报', ((driftAfter && driftAfter.issues) || []).length === 0, JSON.stringify(driftAfter && driftAfter.issues).slice(0, 260));

    const rb = await j('POST', `/api/publish/${jobId}/rollback`, {});
    ok('TC-16-04 发布回滚成功', rb.status === 200 && rb.success === true, JSON.stringify(rb).slice(0, 240));
    const textAfterRb = fs.readFileSync(NPCS_ABS, 'utf8');
    ok('TC-16-04 回滚后 npcs.json 与发布前逐字节一致', textAfterRb === NPCS_TEXT_BEFORE, `len ${textAfterRb.length} vs ${NPCS_TEXT_BEFORE.length}`);
    const detail1Rb = (await j('GET', `/api/assets/${npc1.id}`)).data;
    ok('TC-16-04 回滚后库数据同步还原（无 dialogue_entries / draft）',
      detail1Rb.data.dialogue_entries === undefined && eq(detail1Rb.data, ORIG_NPCS.entries[0]) && detail1Rb.status === 'draft',
      JSON.stringify(detail1Rb.data).slice(0, 220));

    console.log(`\n通过 ${pass} / 失败 ${fail}`);
    if (fail > 0) process.exitCode = 1;
  } finally {
    srv.kill('SIGTERM');
    await sleep(300);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
