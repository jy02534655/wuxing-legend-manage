// routes/observability.js — AB-PLAN-86 / AB-REQ-90 / A192（会话 BR）：独立可观测性路由模块
//
// 边界说明：本文件不自行挂载到 server/src/index.js（该文件由会话 C 独占），由 C/BH 按
// docs/交接-P2-BR到C.md 的一行示例决定是否挂载与挂载路径。未挂载前端点上不存在，文档不得写成已生效。
//
// 端点契约（default export 为 express.Router）：
//   GET {mount}/healthz  200 轻量存活：不访问 DB、不读文件，仅返回进程存活与 uptime
//   GET {mount}/readyz   200 ready / 503 not_ready：注册库可读 + 已登记项目 + 项目库可只读打开，附导入覆盖状态
//   GET {mount}/metrics  200 JSON 指标：只读有界采集（项目/分类/资产计数、最近 publish_job 成功/失败/回滚、
//                        只读分类 blocked、BE/BF 缓存命中（缺失时 stats=null + reason）、慢请求 TopN 与最近记录）
//   ?top=N               仅 /metrics 使用：慢请求 TopN 条数，1..50，默认 10
//
// 可选慢请求中间件：
//   import observabilityRoutes, { slowRequestMiddleware } from './routes/observability.js';
//   app.use(slowRequestMiddleware); // 或 app.use(createSlowRequestMiddleware({ thresholdMs: 500 }))
import express from 'express';
import {
  collectMetrics,
  collectReadiness,
  getObservabilityUptimeSeconds,
  DEFAULT_SLOW_TOP_N,
  MAX_SLOW_TOP_N,
} from '../core/metrics.js';

const r = express.Router();

function clampTop(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_SLOW_TOP_N;
  return Math.max(1, Math.min(MAX_SLOW_TOP_N, Math.floor(n)));
}

// 轻量存活探针：零依赖访问、零 IO，任何情况下尽量 200（除非进程已退出）
r.get('/healthz', (req, res) => {
  res.json({
    success: true,
    data: {
      status: 'ok',
      service: 'asset-board',
      uptime_s: getObservabilityUptimeSeconds(),
      time: new Date().toISOString(),
    },
  });
});

// 就绪探针：依赖与导入状态只读检查；未就绪返回 503 且 success=false
r.get('/readyz', async (req, res) => {
  try {
    const data = await collectReadiness();
    if (data.ready) return res.json({ success: true, data });
    const errors = [];
    for (const c of data.checks || []) {
      if (!c.ok) errors.push({ field: c.name, message: c.detail });
    }
    if (!errors.length) errors.push({ field: 'ready', message: '服务尚未就绪' });
    return res.status(503).json({ success: false, data, errors });
  } catch (e) {
    return res.status(503).json({
      success: false,
      data: { ready: false, status: 'not_ready', error: String((e && e.message) || e) },
      errors: [{ field: '', message: String((e && e.message) || e) }],
    });
  }
});

// JSON 指标：只读有界采集；?top=N 控制慢请求 TopN（1..50）
r.get('/metrics', async (req, res) => {
  try {
    const topN = clampTop(req.query.top);
    const data = await collectMetrics({ slowTopN: topN });
    return res.json({ success: true, data });
  } catch (e) {
    return res.status(500).json({
      success: false,
      errors: [{ field: '', message: String((e && e.message) || e) }],
    });
  }
});

export {
  createSlowRequestMiddleware,
  slowRequestMiddleware,
  createSlowRequestStore,
  recordSlowRequest,
  getSlowRequests,
  getSlowRequestTopN,
  getSlowRequestStats,
  resetSlowRequests,
} from '../core/metrics.js';

export default r;
