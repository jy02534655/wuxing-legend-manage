@echo off
setlocal
cd /d "%~dp0"
title asset-board Launcher

echo.
echo ============================================
echo   asset-board one-click launcher
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] node not found. Install Node.js 22.5+ first.
  pause
  exit /b 1
)

rem Data layer uses node:sqlite, requires Node.js 22.5+
for /f "delims=" %%v in ('node -p "process.versions.node"') do set "NODE_VER=%%v"
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a > 22 || (a === 22 && b >= 5) ? 0 : 1)"
if errorlevel 1 (
  echo [ERROR] Node.js %NODE_VER% detected. asset-board requires Node.js 22.5+ because the data layer uses node:sqlite.
  echo        Please install Node.js 22.5+ and run this script again.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm not found. Check Node.js installation.
  pause
  exit /b 1
)

if not exist "%~dp0asset-board\server\node_modules" (
  echo [SETUP] Installing server dependencies...
  call npm --prefix "%~dp0asset-board\server" install
  if errorlevel 1 ( echo [ERROR] Server dependency install failed & pause & exit /b 1 )
)
if not exist "%~dp0asset-board\web\node_modules" (
  echo [SETUP] Installing web dependencies...
  call npm --prefix "%~dp0asset-board\web" install
  if errorlevel 1 ( echo [ERROR] Web dependency install failed & pause & exit /b 1 )
)
if not exist "%~dp0asset-board\web\dist\index.html" (
  echo [SETUP] Building web UI...
  call npm --prefix "%~dp0asset-board\web" run build
  if errorlevel 1 ( echo [ERROR] Web build failed & pause & exit /b 1 )
)

rem All services are managed by the Node launcher:
rem   - every run force-restarts the backend on port 5280 (latest code)
rem   - closing this window / Ctrl+C stops everything
cd /d "%~dp0asset-board"
node start-all.mjs
echo.
echo All services stopped. Press any key to close this window.
pause
