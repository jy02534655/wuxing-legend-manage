// start-all.mjs — asset-board 一键启动：后端 5280（同时托管已构建的前端）
// 用法：node start-all.mjs        （默认 5280）
//      node start-all.mjs --dev  （同时起 vite 开发服务器 5281）
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fs from 'node:fs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const children = [];
let exiting = false;
const shutdown = () => {
  if (exiting) return;
  exiting = true;
  for (const c of children) { try { c.kill('SIGTERM'); } catch { /* noop */ } }
  setTimeout(() => process.exit(0), 800).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const dev = process.argv.includes('--dev');
const server = spawn(process.execPath, ['src/index.js'], {
  cwd: join(ROOT, 'server'),
  env: { ...process.env, PORT: process.env.PORT || '5280' },
  stdio: 'inherit',
});
children.push(server);

if (dev) {
  const web = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev'], {
    cwd: join(ROOT, 'web'),
    stdio: 'inherit',
  });
  children.push(web);
}

if (!fs.existsSync(join(ROOT, 'web', 'dist'))) {
  console.log('[start-all] 提示：web/dist 不存在，请先执行 cd web && npm install && npm run build');
}
