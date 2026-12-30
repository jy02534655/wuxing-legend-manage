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
