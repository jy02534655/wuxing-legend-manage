// tests/inline_edit.test.mjs — 会话 AS（AB-PLAN-63 / AB-REQ-67 / A169）
// 端口 5256（只读预留，不启服务）：白名单、校验边界、patch 结构、只读拦截与「仅草稿不发布」契约
// + 隔离 mock PUT（不写真实库、不碰 5280、不写真实游戏仓）。
// 用法：node asset-board/tests/inline_edit.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.INLINE_EDIT_TEST_PORT || 5256);

const inline = await import('../web/src/lib/inlineEdit.js');
const {
  INLINE_NUMERIC_FIELDS, INLINE_EDITABLE_FIELDS, ITEM_TABLE_INLINE_FIELDS,
  isInlineEditableField, inlineFieldSpec, inlineFieldsForCategory,
  normalizeInlineText, validateInlineValue, buildInlinePatch, isInlineEditBlocked,
} = inline;

let pass = 0;
let fail = 0;
const ok = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} → ${e.message}`); }
};
const okAsync = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} → ${e.message}`); }
};
function checkFreePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

async function main() {
  console.log(`[AS] 列表行内快速改值回归（端口 ${PORT} 只读预留，不启活服务）`);
  await okAsync(`端口 ${PORT} 可用且与其它会话不冲突`, async () => {
    assert.equal(await checkFreePort(PORT), true, `port ${PORT} busy`);
  });

  console.log('[AS-1] 白名单与纯函数');
  ok('覆盖道具/怪物主要数值字段（price/max_stack/weight/level/exp/atk/def/hp/chance 等）', () => {
    for (const k of ['price', 'max_stack', 'weight', 'max_durability', 'required_amount', 'rarity', 'heal_amount', 'heal_mp', 'level', 'exp', 'atk', 'def', 'hp', 'chance']) {
      assert.equal(isInlineEditableField(k), true, k);
      assert.ok(INLINE_NUMERIC_FIELDS[k].label, `${k} 缺中文标签`);
    }
  });
  ok('常用数值列对齐真实 ItemList / category_def 字段', () => {
    assert.deepEqual(inlineFieldsForCategory('original_item'), ITEM_TABLE_INLINE_FIELDS.map((f) => f.field));
    for (const f of ITEM_TABLE_INLINE_FIELDS) {
      assert.equal(isInlineEditableField(f.field), true, f.field);
      assert.equal(typeof f.label, 'string');
    }
  });
  ok('禁主键、只读字段、嵌套 stats.*、JSON 原文与未列字段', () => {
    for (const k of ['id', 'asset_id', 'uid', 'biz_key', 'original_item_id', 'item_id', 'display_name', 'name', 'category', 'status', 'data', 'stats', 'stats_raw', 'flags', 'source_fields', 'original_snapshot', 'read_only', 'publish_job', 'stats.min_dc', 'stats.max_hp', 'data.price', 'unknown_field']) {
      assert.equal(isInlineEditableField(k), false, `不应允许 ${k}`);
      assert.equal(inlineFieldSpec(k), null, `不应给出规格 ${k}`);
    }
  });
  ok('非法/空值/越界/非整数/表达式一律中文报错且不产生 patch', () => {
    const cases = [
      ['price', '', '不能为空'],
      ['price', '   ', '不能为空'],
      ['price', 'abc', '纯数字'],
      ['price', '1e3', '纯数字'],
      ['price', '0x10', '纯数字'],
      ['price', '100元', '纯数字'],
      ['price', '-1', '超出范围'],
      ['price', '2147483648', '超出范围'],
      ['price', '12.5', '整数'],
      ['max_stack', '0', '超出范围'],
      ['weight', '65536', '超出范围'],
      ['required_amount', '100000', '超出范围'],
      ['chance', '100.1', '超出范围'],
      ['rarity', '11', '超出范围'],
    ];
    for (const [field, raw, phrase] of cases) {
      const r = buildInlinePatch({ data: { [field]: 1 } }, field, raw);
      assert.equal(r.ok, false, `${field}=${raw} 应拒绝`);
      assert.equal(r.patch, null, `${field}=${raw} 不应产生 patch`);
      assert.ok(r.error.includes(phrase), `${field}=${raw} 中文报错不匹配：${r.error}`);
      assert.ok(/[\u4e00-\u9fa5]/.test(r.error), `报错非中文：${r.error}`);
    }
  });
  ok('合法输入 patch 仅含单字段数值，未变化不产生 patch', () => {
    const asset = { id: 'ast_1', data: { price: 100, max_stack: 50, stats: { min_dc: 3 } } };
    assert.deepEqual(buildInlinePatch(asset, 'price', ' 250 '), { ok: true, patch: { price: 250 }, error: '' });
    assert.deepEqual(buildInlinePatch(asset, 'weight', '12.5'), { ok: true, patch: { weight: 12.5 }, error: '' });
    assert.deepEqual(buildInlinePatch(asset, 'price', '100'), { ok: false, patch: null, error: '「价格」未发生变化，无需保存' });
    assert.equal(normalizeInlineText('1,200'), '1200');
    assert.deepEqual(buildInlinePatch(asset, 'stats.min_dc', '9'), { ok: false, patch: null, error: '字段「stats.min_dc」不允许行内编辑（禁主键 / 嵌套对象 / JSON 原文）' });
  });
  ok('只读分类判定动态读 read_only，不硬编码清单', () => {
    assert.deepEqual(isInlineEditBlocked({ read_only: true, read_only_reason: '只读浏览' }), { blocked: true, reason: '只读浏览' });
    assert.deepEqual(isInlineEditBlocked({ read_only: false }), { blocked: false, reason: '' });
    assert.deepEqual(isInlineEditBlocked(null), { blocked: false, reason: '' });
    const ro = buildInlinePatch({ data: { price: 1 } }, 'price', '2', { readOnly: true, readOnlyReason: '只读浏览' });
    assert.equal(ro.ok, false);
    assert.equal(ro.patch, null);
    assert.ok(ro.error.includes('只读分类不可行内改值'));
    assert.equal(buildInlinePatch({ read_only: true, data: { price: 1 } }, 'price', '2').ok, false);
  });
  ok('校验边界与 editor schema 一致（price/weight/max_stack/required_amount）', () => {
    assert.equal(validateInlineValue('price', '0').ok, true);
    assert.equal(validateInlineValue('price', '2147483647').ok, true);
    assert.equal(validateInlineValue('price', '2147483648').ok, false);
    assert.equal(validateInlineValue('max_stack', '9999999').ok, true);
    assert.equal(validateInlineValue('max_stack', '10000000').ok, false);
    assert.equal(validateInlineValue('weight', '0').ok, true);
    assert.equal(validateInlineValue('weight', '65535').ok, true);
    assert.equal(validateInlineValue('weight', '65535.1').ok, false);
    assert.equal(validateInlineValue('required_amount', '99999').ok, true);
    assert.equal(validateInlineValue('required_amount', '100000').ok, false);
  });

  console.log('[AS-2 / AS-3] 组件契约、草稿隔离与「仅草稿不发布」');
  ok('源码契约：InlineValueEditor 双击/Enter/ESC/失焦/中文报错/草稿提示/去发布提示齐全', () => {
    const s = read('web/src/components/InlineValueEditor.vue');
    for (const token of ['@dblclick.stop="startEdit"', '@keyup.enter.stop.prevent="commit"', '@keyup.esc.stop.prevent="cancel"', '@blur="onBlur"', "method: 'PUT'", "api('/assets/'", "status: 'draft'", '已入草稿，待去发布', 'emit(\'saved\'']) {
      assert.ok(s.includes(token), `InlineValueEditor.vue 缺 ${token}`);
    }
    const code = s.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!code.includes('/api/publish'), 'InlineValueEditor 不得触碰发布接口');
    assert.ok(s.includes('buildInlinePatch') && s.includes('isInlineEditBlocked'), '组件必须走白名单与只读判定');
  });
  ok('源码契约：ItemList.vue 接入常用数值列且不改路由/导航/详情大弹窗', () => {
    const s = read('web/src/views/ItemList.vue');
    for (const token of ['InlineValueEditor', 'inlineColumns', 'onInlineSaved', "/categories/item/editor", "/categories/original_item/editor", 'row.asset_id']) {
      assert.ok(s.includes(token), `ItemList.vue 缺 ${token}`);
    }
    assert.ok(!s.includes('/api/publish') && !s.includes("'/publish'"), 'ItemList 行内保存不得发起发布');
    assert.ok(!s.includes('router.js'), '不改路由');
  });
  ok('源码契约：inlineEdit.js 禁发布、禁主键、禁嵌套字段', () => {
    const s = read('web/src/lib/inlineEdit.js');
    const code = s.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/\b(api|fetch)\s*\(/.test(code), 'inlineEdit 纯函数不应发请求');
    assert.ok(s.includes('FORBIDDEN_FIELDS') && s.includes("field.includes('.')"));
  });
  await okAsync('隔离 mock PUT：合法值仅写草稿（status=draft），不产生任何 publish 请求', async () => {
    const calls = [];
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        calls.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, data: { id: 'ast_1', ...(body ? JSON.parse(body) : {}) } }));
      });
    });
    const mockPort = await new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));
    try {
      const asset = { id: 'ast_1', data: { price: 100, max_stack: 50 } };
      const built = buildInlinePatch(asset, 'price', '250');
      assert.equal(built.ok, true);
      const r = await fetch(`http://127.0.0.1:${mockPort}/api/assets/${asset.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: { ...asset.data, ...built.patch }, status: 'draft' }),
      });
      assert.equal(r.status, 200);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].method, 'PUT');
      assert.equal(calls[0].url, '/api/assets/ast_1');
      assert.deepEqual(calls[0].body.data, { price: 250, max_stack: 50 });
      assert.equal(calls[0].body.status, 'draft');
      assert.ok(!calls.some((c) => /publish/i.test(c.url)), '不得触发发布');
      assert.ok(!calls.some((c) => c.method !== 'PUT'), '只应调用 PUT /api/assets/:id');
    } finally { await new Promise((resolve) => srv.close(resolve)); }
  });

  console.log(`[AS 汇总] ${pass} 通过 / ${fail} 失败`);
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
