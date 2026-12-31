// index.js — Express 入口：挂载路由 + 统一错误处理（默认仅本机访问）
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findProject } from './routes/_ctx.js';
import projectRoutes from './routes/project.js';
import categoryRoutes from './routes/categories.js';
import assetRoutes from './routes/assets.js';
import probRoutes from './routes/prob.js';
import configRoutes from './routes/configs.js';
import validateRoutes from './routes/validate.js';
import importRoutes from './routes/import.js';
import backupRoutes from './routes/backup.js';
import mediaRoutes from './routes/media.js';
import publishRoutes from './routes/publish.js';
import probEntryRoutes from './routes/probEntries.js';
import questRoutes from './routes/quests.js';
import originalRoutes from './routes/original.js';
import savesRoutes from './routes/saves.js';
import gmRoutes from './routes/gm.js';
import domainRoutes from './routes/domain.js';
import p2OriginalRoutes from './routes/p2Original.js';
import playerRoutes from './routes/player.js';
import searchRoutes from './routes/search.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 5280);
const HOST = process.env.HOST || '127.0.0.1';
const TOKEN = process.env.ASSETBOARD_TOKEN || '';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);
const isLoopback = (h) => LOOPBACK.has(String(h || '').toLowerCase());
if (!isLoopback(HOST) && !TOKEN) {
  console.error('[asset-board] 拒绝启动：HOST 非本机地址时必须设置 ASSETBOARD_TOKEN 环境变量。');
  process.exit(1);
}

app.use(express.json({ limit: '50mb' }));

app.use('/api', (req, res, next) => {
  const host = String(req.get('host') || '').split(':')[0].toLowerCase();
  if (host && !isLoopback(host) && !TOKEN) return res.status(403).json({ success: false, message: '非本机 Host 头被拒绝：本服务仅允许本机访问' });
  next();
});

if (TOKEN) {
  const tokenBuf = Buffer.from(TOKEN);
  const COOKIE = 'assetboard_token';
  const equal = (s) => { if (!s) return false; const g = Buffer.from(s); return g.length === tokenBuf.length && crypto.timingSafeEqual(g, tokenBuf); };
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') return next();
    const auth = String(req.get('authorization') || '');
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const q = req.query.token ? String(req.query.token) : '';
    const ck = String(req.get('cookie') || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(`${COOKIE}=`));
    const cookie = ck ? decodeURIComponent(ck.slice(COOKIE.length + 1)) : '';
    if (equal(bearer) || equal(q) || equal(cookie)) return next();
    res.status(401).json({ success: false, errors: [{ field: '', message: '需要 ASSETBOARD_TOKEN' }] });
  });
}

// 项目上下文（media/file 等需要）
app.use('/api', (req, res, next) => { req.project = findProject(req); next(); });

app.get('/api/health', (req, res) => res.json({ success: true, data: { ok: true, name: 'asset-board', time: new Date().toISOString(), token_required: !!TOKEN } }));
app.use('/api/projects', projectRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/assets', assetRoutes);
app.use('/api/prob-tables', probRoutes);
app.use('/api/configs', configRoutes);
app.use('/api/validate', validateRoutes);
app.use('/api/import', importRoutes);
app.use('/api/backup', backupRoutes);
app.use('/api/backups', backupRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/publish', publishRoutes);
app.use('/api/prob-entries', probEntryRoutes);
app.use('/api/quests', questRoutes);
app.use('/api/original', originalRoutes);
app.use('/api/saves', savesRoutes);
app.use('/api/gm', gmRoutes);
// TD-01 收敛：E 交付的 R 层只读增强口径（p2Original）先挂，domain.js 已删除重复的 P2 C-6 段
app.use('/api/domain', p2OriginalRoutes);
app.use('/api/domain', domainRoutes);
app.use('/api/player', playerRoutes);
app.use('/api/search', searchRoutes);

// 前端构建产物（web/dist）
const dist = path.resolve(__dirname, '../../web/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(dist, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ success: false, errors: [{ field: '', message: String(err.message || err) }] });
});

const server = app.listen(PORT, HOST, () => {
  console.log(`[asset-board] http://${HOST}:${PORT}  (web dist: ${fs.existsSync(dist) ? '已构建' : '未构建，开发模式用 vite'})`);
});
export default server;
