// gm.js — GM 网页桥接代理（AB-PLAN-15 / 游戏仓 TOOL-005）
// 管理台不直连游戏进程：由本路由转发到本地桥接（游戏进程内仅回环 + 令牌）。
// 安全边界：
//   1. 桥接地址与令牌只来自环境变量（ASSETBOARD_GM_URL / ASSETBOARD_GM_TOKEN），
//      不落库、不进任何 API 响应、不下发前端包；
//   2. 动作白名单以游戏仓桥接为最终裁决方，本路由只做前置拦截（防误调）；
//   3. 桥接不可达时返回 503 + 明确原因，不把上游异常吞成 500。
import express from 'express';
import { resolveProject } from './_ctx.js';
import { getDb, logChange } from '../core/db.js';

const r = express.Router();

const BRIDGE_URL = String(process.env.ASSETBOARD_GM_URL || 'http://127.0.0.1:5291').replace(/\/+$/, '');
const BRIDGE_TOKEN = String(process.env.ASSETBOARD_GM_TOKEN || process.env.LEGEND_GM_TOKEN || '');
const TIMEOUT_MS = Number(process.env.ASSETBOARD_GM_TIMEOUT_MS || 5000);
const BRIDGE_LABEL = '游戏桥接未连接：请启动游戏进程并配置 LEGEND_GM_TOKEN（管理台侧地址 ASSETBOARD_GM_URL）';

// 与游戏仓 scripts/dev/gm_bridge.gd 的 ACTIONS 对齐；桥接仍是最终裁决方。
const ALLOWED_ACTIONS = new Set([
  'set_level', 'set_xp_current', 'set_xp_total', 'set_gold', 'add_gold', 'set_capacity',
  'give_item', 'equip_item', 'teleport', 'spawn_monsters', 'clear_enemies', 'unstuck',
  'set_game_day', 'set_game_time', 'learn_skill', 'upgrade_skill',
  'quest_accept', 'quest_turn_in', 'achievement_claim', 'undo', 'rollback',
  'list_items', 'list_maps', 'list_monsters', 'list_npcs', 'list_skills', 'list_quests',
  'list_achievements', 'list_spawn_regions',
]);

// 参数契约：与 web/src/views/Gm.vue 的 ACTIONS / validateActionArgs 同口径
// （kind: int 整数 / string 非空 / bool 布尔；required 必填；example 为界面示例文本，example_value 为机器可用示例值）。
// 该表仅提供元数据，不新增或放宽白名单：对外动作集合始终由 ALLOWED_ACTIONS 派生。
const ACTION_CONTRACTS = {
  set_level: { label: '设置等级', group: '角色', desc: '直接设定角色等级', args: [{ name: 'level', kind: 'int', required: true, label: '等级', default: 10, example: '10（1–200）', example_value: 10 }] },
  set_xp_current: { label: '设置当前经验', group: '角色', desc: '设定当前等级内的经验值', args: [{ name: 'value', kind: 'int', required: true, label: '当前经验', default: 0, example: '0', example_value: 0 }] },
  set_xp_total: { label: '设置经验上限', group: '角色', desc: '按累计经验重算等级与当前经验', args: [{ name: 'total', kind: 'int', required: true, label: '经验上限', default: 1000, example: '1000', example_value: 1000 }] },
  set_gold: { label: '设置金币', group: '角色', desc: '直接设定金币数量', args: [{ name: 'value', kind: 'int', required: true, label: '金币', default: 1000, example: '1000', example_value: 1000 }] },
  add_gold: { label: '增减金币', group: '角色', desc: '正数增加、负数减少金币', args: [{ name: 'amount', kind: 'int', required: true, label: '增减量', default: 100, example: '100 或 -50', example_value: 100 }] },
  set_capacity: { label: '设置背包容量', group: '角色', desc: '设定背包格子上限', args: [{ name: 'n', kind: 'int', required: true, label: '容量', default: 40, example: '40', example_value: 40 }] },
  teleport: { label: '传送', group: '角色', desc: '传送到指定地图', args: [
    { name: 'map_id', kind: 'string', required: true, label: '地图 ID', example: 'town', example_value: 'town' },
    { name: 'ignore_level', kind: 'bool', required: false, label: '忽略等级', default: false, example: 'false', example_value: false },
  ] },
  unstuck: { label: '脱困', group: '角色', desc: '卡地图 / 卡坐标时强制脱困', args: [] },
  give_item: { label: '给物品', group: '道具装备', desc: '向背包发放物品，可自动装备', args: [
    { name: 'item_id', kind: 'string', required: true, label: '物品 ID', example: 'iron_sword', example_value: 'iron_sword' },
    { name: 'qty', kind: 'int', required: false, label: '数量', default: 1, example: '1', example_value: 1 },
    { name: 'equip', kind: 'bool', required: false, label: '自动装备', default: false, example: 'false', example_value: false },
  ] },
  equip_item: { label: '装备物品', group: '道具装备', desc: '把背包内指定物品装备到角色', args: [{ name: 'item_id', kind: 'string', required: true, label: '物品 ID', example: 'iron_sword', example_value: 'iron_sword' }] },
  list_items: { label: '读取物品表（只读）', group: '道具装备', readonly: true, desc: '只读查询游戏内物品定义', args: [] },
  spawn_monsters: { label: '刷怪', group: '刷怪', desc: '在角色附近生成指定怪种', args: [
    { name: 'kind', kind: 'string', required: true, label: '怪种 kind', example: 'hen', example_value: 'hen' },
    { name: 'count', kind: 'int', required: true, label: '数量', default: 1, example: '1', example_value: 1 },
    { name: 'level', kind: 'int', required: true, label: '等级', default: 1, example: '1', example_value: 1 },
    { name: 'is_boss', kind: 'bool', required: false, label: 'BOSS', default: false, example: 'false', example_value: false },
  ] },
  clear_enemies: { label: '清怪', group: '刷怪', desc: '清除当前视野内的敌对怪物', args: [] },
  undo: { label: '撤销一步', group: '撤销回滚', desc: '撤销上一步 GM 改动', args: [] },
  rollback: { label: '回滚整段', group: '撤销回滚', desc: '回滚本段 GM 会话的全部改动', args: [] },
  set_game_day: { label: '设置游戏天数', group: '时间与成长', desc: '设定世界天数', args: [{ name: 'value', kind: 'int', required: true, label: '天数', default: 1, example: '1', example_value: 1 }] },
  set_game_time: { label: '设置游戏时间', group: '时间与成长', desc: '设定当天分钟数', args: [{ name: 'minutes', kind: 'int', required: true, label: '分钟', default: 0, example: '0', example_value: 0 }] },
  learn_skill: { label: '学习技能', group: '时间与成长', desc: '让角色学习技能', args: [{ name: 'skill_name', kind: 'string', required: true, label: '技能名', example: '火球术', example_value: '火球术' }] },
  upgrade_skill: { label: '升级技能', group: '时间与成长', desc: '升级已学技能', args: [{ name: 'skill_name', kind: 'string', required: true, label: '技能名', example: '火球术', example_value: '火球术' }] },
  quest_accept: { label: '接受任务', group: '时间与成长', desc: '接受指定任务', args: [{ name: 'quest_id', kind: 'string', required: true, label: '任务 ID', example: 'q_main_01_01', example_value: 'q_main_01_01' }] },
  quest_turn_in: { label: '交付任务', group: '时间与成长', desc: '交付指定任务', args: [{ name: 'quest_id', kind: 'string', required: true, label: '任务 ID', example: 'q_main_01_01', example_value: 'q_main_01_01' }] },
  achievement_claim: { label: '领取成就', group: '时间与成长', desc: '领取指定成就奖励', args: [{ name: 'achievement_id', kind: 'string', required: true, label: '成就 ID', example: 'ach_001', example_value: 'ach_001' }] },
  list_maps: { label: '读取地图表', group: '只读查询', readonly: true, desc: '只读查询地图定义', args: [] },
  list_monsters: { label: '读取怪物表', group: '只读查询', readonly: true, desc: '只读查询怪物定义', args: [] },
  list_npcs: { label: '读取 NPC 表', group: '只读查询', readonly: true, desc: '只读查询 NPC 定义', args: [] },
  list_skills: { label: '读取技能表', group: '只读查询', readonly: true, desc: '只读查询技能定义', args: [] },
  list_quests: { label: '读取任务表', group: '只读查询', readonly: true, desc: '只读查询任务定义', args: [] },
  list_achievements: { label: '读取成就表', group: '只读查询', readonly: true, desc: '只读查询成就定义', args: [] },
  list_spawn_regions: { label: '读取刷怪区', group: '只读查询', readonly: true, desc: '只读查询地图刷怪区', args: [] },
};

const GROUP_HINTS = {
  '角色': '数值 / 位置 / 容量',
  '道具装备': '给物 / 装备 / 只读查询物品表',
  '刷怪': '刷怪 / 清怪',
  '撤销回滚': '撤销一步 / 回滚整段',
  '时间与成长': '天数 / 时间 / 技能 / 任务 / 成就',
  '只读查询': '只读查询游戏内定义',
};
const GROUP_ORDER = ['角色', '道具装备', '刷怪', '撤销回滚', '时间与成长', '只读查询'];

function buildActionSchema(type, contract) {
  const args = Array.isArray(contract.args) ? contract.args : [];
  const required = args.filter((a) => a.required).map((a) => a.name);
  const argTypes = {};
  const example = {};
  const normalizedArgs = args.map((a) => {
    argTypes[a.name] = a.kind;
    if (a.example_value !== undefined) example[a.name] = a.example_value;
    else if (a.default !== undefined) example[a.name] = a.default;
    const out = { name: a.name, kind: a.kind, type: a.kind, required: !!a.required, label: a.label || a.name, example: a.example };
    if (a.default !== undefined) out.default = a.default;
    if (a.example_value !== undefined) out.example_value = a.example_value;
    return out;
  });
  return {
    type,
    label: contract.label || type,
    group: contract.group || '未分组',
    desc: contract.desc || '',
    readonly: !!contract.readonly,
    required,
    arg_types: argTypes,
    args: normalizedArgs,
    example,
  };
}

function buildSchema() {
  // 动作集合严格按 ALLOWED_ACTIONS 派生；契约表里多余的动作不会出现在响应中。
  const actions = [];
  for (const type of ALLOWED_ACTIONS) {
    const contract = ACTION_CONTRACTS[type] || { label: type, group: '未分组', desc: '', args: [] };
    actions.push(buildActionSchema(type, contract));
  }
  const groups = [];
  const seen = new Set();
  for (const g of [...GROUP_ORDER, ...actions.map((a) => a.group)]) {
    if (seen.has(g)) continue;
    seen.add(g);
    const list = actions.filter((a) => a.group === g).map((a) => a.type);
    if (!list.length) continue;
    groups.push({ name: g, hint: GROUP_HINTS[g] || '', actions: list });
  }
  return {
    count: actions.length,
    allowed_actions: [...ALLOWED_ACTIONS],
    actions,
    groups,
    validation: {
      rules: { int: '整数（Number.isInteger）', string: '非空字符串', bool: '布尔值，缺省 false' },
      note: '与 web/src/views/Gm.vue 的 validateActionArgs 同口径；白名单与令牌策略未变',
    },
  };
}

// AB-035 分页口径：数组取末值；空/缺省/非有限 → 默认值；有限值 floor 后夹紧 [min,max]。
function parsePagingInt(raw, def, min, max) {
  let v = Array.isArray(raw) ? raw[raw.length - 1] : raw;
  if (v === undefined || v === null || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  const f = Math.floor(n);
  if (f < min) return min;
  if (f > max) return max;
  return f;
}

function normalizeAuditTime(raw, isEnd) {
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw + (isEnd ? 'T23:59:59.999Z' : 'T00:00:00.000Z');
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

function parseChanges(text) {
  try {
    const v = JSON.parse(text || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function csvCell(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function auditToCsv(items) {
  const header = ['id', 'time', 'action', 'action_kind', 'operator', 'args', 'changes'];
  const lines = [header.join(',')];
  for (const it of items) {
    lines.push([
      it.id,
      it.time,
      it.action,
      it.action_kind,
      it.operator,
      JSON.stringify(it.args),
      JSON.stringify(it.changes),
    ].map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
}

async function withProjectAsync(req, res, fn) {
  const { project, error, projects } = resolveProject(req);
  if (!project) {
    res.status(400).json({ success: false, errors: [{ field: 'project', message: error }], projects: projects || [] });
    return;
  }
  try {
    const db = getDb(project);
    const out = await fn(project, db);
    if (res.headersSent) return;
    if (out && out.__status) {
      const body = out.__body || {};
      res.status(out.__status).json({ success: false, errors: [{ field: '', message: body.message || '上游不可达' }], data: body });
      return;
    }
    if (out !== undefined) res.json({ success: true, data: out });
    else res.status(404).json({ success: false, errors: [{ field: '', message: '未找到对应记录' }] });
  } catch (e) {
    res.status(500).json({ success: false, errors: [{ field: '', message: String((e && e.message) || e) }] });
  }
}

// 转发到桥接；上游不可达 → 503 + 明确原因
async function callBridge(path, { method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers = { accept: 'application/json' };
    if (BRIDGE_TOKEN) headers.authorization = 'Bearer ' + BRIDGE_TOKEN;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const resp = await fetch(BRIDGE_URL + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await resp.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = { ok: false, error: 'invalid_upstream_response' }; }
    return { status: resp.status, data };
  } catch (e) {
    const reason = (e && e.name === 'AbortError') ? 'bridge_timeout' : 'bridge_unreachable';
    return { status: 503, data: { ok: false, error: reason, message: BRIDGE_LABEL } };
  } finally {
    clearTimeout(timer);
  }
}

r.get('/health', (req, res) => withProjectAsync(req, res, async () => {
  const up = await callBridge('/gm/health');
  const connected = up.status === 200 && !!(up.data && up.data.ok);
  return {
    connected,
    bridge_url: BRIDGE_URL,
    token_configured: !!BRIDGE_TOKEN,
    upstream: connected ? up.data : null,
    message: connected ? '' : BRIDGE_LABEL,
  };
}));

r.get('/state', (req, res) => withProjectAsync(req, res, async () => {
  const up = await callBridge('/gm/state');
  if (up.status === 503) return { __status: 503, __body: { ok: false, error: up.data.error || 'bridge_unreachable', message: up.data.message || BRIDGE_LABEL } };
  if (up.status !== 200) return { ok: false, error: up.data.error || 'bridge_error', message: up.data.message || BRIDGE_LABEL, upstream: up.data };
  return { ok: true, state: up.data };
}));

r.get('/history', (req, res) => withProjectAsync(req, res, async () => {
  const up = await callBridge('/gm/history');
  if (up.status === 503) return { __status: 503, __body: { ok: false, error: up.data.error || 'bridge_unreachable', message: up.data.message || BRIDGE_LABEL } };
  if (up.status !== 200) return { ok: false, error: up.data.error || 'bridge_error', message: up.data.message || BRIDGE_LABEL, upstream: up.data };
  return { ok: true, items: Array.isArray(up.data.items) ? up.data.items : [] };
}));

// 只读动作 schema：由 ALLOWED_ACTIONS 派生（AB-PLAN-38 / T-1），不新增或放宽任何动作
r.get('/schema', (req, res) => withProjectAsync(req, res, async () => buildSchema()));

// 只读审计留痕：查本地 change_log 中 entity='gm' 的记录（AB-PLAN-38 / T-2）
// 支持 action / from / to / limit / page / format=csv；桥接不可达时仅返回本地留痕并标注「桥接历史不可用」
r.get('/audit', (req, res) => withProjectAsync(req, res, async (project, db) => {
  const q = req.query || {};
  const pick = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
  const limit = parsePagingInt(pick(q.limit), 50, 1, 500);
  const page = parsePagingInt(pick(q.page), 1, 1, Number.MAX_SAFE_INTEGER);
  const action = String(pick(q.action) || '').trim();
  const fromRaw = String(pick(q.from) || '').trim();
  const toRaw = String(pick(q.to) || '').trim();
  const format = String(pick(q.format) || 'json').toLowerCase();
  const from = normalizeAuditTime(fromRaw, false);
  const to = normalizeAuditTime(toRaw, true);
  if (from === null || to === null) {
    return { __status: 400, __body: { message: `时间参数非法：${from === null ? 'from' : 'to'}（支持 YYYY-MM-DD 或 ISO 时间）` } };
  }

  const where = ["project_id = ?", "entity = 'gm'"];
  const params = [project.id];
  if (action) {
    where.push('(entity_id = ? OR action = ?)');
    params.push(action, action);
  }
  if (from) { where.push('created_at >= ?'); params.push(from); }
  if (to) { where.push('created_at <= ?'); params.push(to); }
  const whereSql = where.join(' AND ');

  const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM change_log WHERE ${whereSql}`).get(...params).c || 0);
  const offset = (page - 1) * limit;
  const rows = db.prepare(
    `SELECT id, project_id, entity, entity_id, action, changes, operator, created_at
     FROM change_log WHERE ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
  ).all(...params, limit, offset);
  const items = rows.map((row) => {
    const changes = parseChanges(row.changes);
    return {
      id: row.id,
      time: row.created_at,
      created_at: row.created_at,
      action: row.entity_id,
      action_kind: row.action,
      operator: row.operator || '',
      args: changes && changes.args !== undefined ? changes.args : changes,
      changes,
    };
  });

  // 仅探测桥接可用性；审计行始终来自本地 change_log，不伪造远端记录
  const up = await callBridge('/gm/history');
  const bridgeAvailable = up.status === 200 && !!(up.data && up.data.ok);
  const bridgeMessage = bridgeAvailable
    ? ''
    : ('桥接历史不可用：' + ((up.data && (up.data.message || up.data.error)) || BRIDGE_LABEL));
  const bridge = {
    available: bridgeAvailable,
    message: bridgeMessage,
    label: bridgeAvailable ? '桥接可用' : '桥接历史不可用',
    history_count: bridgeAvailable && Array.isArray(up.data.items) ? up.data.items.length : 0,
  };

  if (format === 'csv') {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="gm-audit-${stamp}.csv"`);
    res.setHeader('X-GM-Audit-Bridge', bridgeAvailable ? 'available' : 'unavailable');
    res.send(auditToCsv(items));
    return undefined;
  }

  return {
    source: 'local_change_log',
    bridge,
    warning: bridgeAvailable ? '' : '桥接历史不可用：仅返回本地 change_log 留痕，未包含远端桥接历史',
    filters: { action, from: fromRaw, to: toRaw },
    total,
    limit,
    page,
    paginated: true,
    has_more: offset + items.length < total,
    items,
  };
}));

r.post('/action', (req, res) => withProjectAsync(req, res, async (project, db) => {
  const body = req.body || {};
  const type = String(body.type || '');
  if (!ALLOWED_ACTIONS.has(type)) {
    return { ok: false, error: 'action_not_allowed', type, message: '该 GM 动作不在已批准的白名单内' };
  }
  const args = body.args && typeof body.args === 'object' ? body.args : {};
  const up = await callBridge('/gm/action', { method: 'POST', body: { type, args } });
  if (up.status === 503) return { __status: 503, __body: { ok: false, error: up.data.error || 'bridge_unreachable', type, message: up.data.message || BRIDGE_LABEL } };
  if (up.status !== 200) {
    return { ok: false, error: up.data.error || 'bridge_error', type, message: up.data.message || BRIDGE_LABEL, upstream: up.data };
  }
  // 成功动作在管理台侧留痕（entity=gm）
  logChange(db, project.id, 'gm', type, 'action', { args }, req.body && req.body.operator ? String(req.body.operator) : 'user');
  return { ok: true, type, result: up.data && up.data.result ? up.data.result : up.data };
}));

export default r;
