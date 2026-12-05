@echo off
setlocal
cd /d "%~dp0"

if not exist ".env.example" (
  echo Error: .env.example was not found in "%~dp0".
  pause
  exit /b 1
)

if exist ".env" (
  choice /c YN /n /m ".env already exists. Overwrite it with values from .env.example? [Y/N]: "
  if errorlevel 2 (
    echo Cancelled. Existing .env was kept.
    pause
    exit /b 0
  )
)

copy /Y ".env.example" ".env" >nul
if errorlevel 1 (
  echo Error: Failed to create .env from .env.example.
  pause
  exit /b 1
)

echo .env was successfully created from .env.example.
echo You can now run start.bat to launch the application.
pause
exit /b 0
