// start-all.mjs — asset-board 一键启动：后端 5280（同时托管已构建的前端）
// 用法：node start-all.mjs        （默认 5280，每次运行强制重启后端）
//      node start-all.mjs --dev  （同时起 vite 开发服务器 5281）
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fs from 'node:fs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5280);
const children = [];
let exiting = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const shutdown = () => {
  if (exiting) return;
  exiting = true;
  for (const c of children) { try { c.kill('SIGTERM'); } catch { /* noop */ } }
  setTimeout(() => process.exit(0), 800).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// 每次运行强制重启后端：结束占用端口的旧进程
function portPid(port) {
  try {
    const out = execSync(`netstat -ano | findstr /c:":${port} " | findstr /c:"LISTENING"`, { shell: 'cmd.exe', encoding: 'utf8' });
    const m = out.trim().match(/(\d+)\s*$/m);
    return m ? m[1] : null;
  } catch { return null; }
}
if (process.platform === 'win32') {
  const old = portPid(PORT);
  if (old && String(old) !== String(process.pid)) {
    console.log(`[start-all] 结束占用 ${PORT} 的旧进程 PID ${old}...`);
    try { execSync(`taskkill /F /PID ${old}`, { shell: 'cmd.exe' }); } catch { /* noop */ }
    await sleep(400);
  }
}

async function waitHealthy(url, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch { /* 还没起来 */ }
    await sleep(300);
  }
  return false;
}

if (!fs.existsSync(join(ROOT, 'web', 'dist', 'index.html'))) {
  console.log('[start-all] 提示：web/dist 不存在，请先执行 cd web && npm install && npm run build（或直接用 一键启用.bat）');
}

const server = spawn(process.execPath, ['src/index.js'], {
  cwd: join(ROOT, 'server'),
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'inherit',
});
children.push(server);

if (process.argv.includes('--dev')) {
  const web = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev'], {
    cwd: join(ROOT, 'web'),
    stdio: 'inherit',
  });
  children.push(web);
}

const healthy = await waitHealthy(`http://127.0.0.1:${PORT}/api/health`);
console.log('');
console.log('============================================');
console.log(`  asset-board 后端 API : http://127.0.0.1:${PORT}${healthy ? '（已就绪）' : '（未就绪，请查看上方日志）'}`);
console.log(`  管理页面             : http://127.0.0.1:${PORT}`);
if (process.argv.includes('--dev')) console.log('  前端开发服务器       : http://127.0.0.1:5281');
console.log('  关闭本窗口 / Ctrl+C 即停止全部服务');
console.log('============================================');
