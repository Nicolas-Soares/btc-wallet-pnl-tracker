@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo Error: Node.js v24+ is required and was not found in PATH.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo Error: npm install failed.
    pause
    exit /b 1
  )
)

if not exist ".env" (
  echo Note: .env not found. Using default settings ^(run setup-env.bat to create .env^).
)

echo Starting Bitcoin PnL Tracker...
call npm start
pause
