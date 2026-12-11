@echo off
rem Starts Engage in this console window and opens the UI in the browser.
rem Closing this window (or Ctrl+C) stops Engage.
setlocal
title Engage
cd /d "%~dp0.."
set "URL=http://127.0.0.1:4317"

powershell -NoProfile -Command "try { Invoke-WebRequest '%URL%/api/state' -UseBasicParsing -TimeoutSec 1 | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  echo Engage ja esta rodando em %URL%. Abrindo no navegador.
  start "" "%URL%"
  timeout /t 4 >nul
  exit /b 0
)

if not exist node_modules (
  echo Instalando dependencias...
  call npm install || goto :fail
)
echo Compilando a interface...
call npm run build --silent || goto :fail

rem Opens the browser as soon as the API answers; runs in this console, so it dies with it.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i = 0; $i -lt 120; $i++) { try { Invoke-WebRequest '%URL%/api/state' -UseBasicParsing -TimeoutSec 1 | Out-Null; Start-Process '%URL%'; break } catch { Start-Sleep -Milliseconds 500 } }"

echo.
echo Engage rodando em %URL%  (feche esta janela para desligar)
echo.
node server/src/index.ts
echo.
echo Engage parou.
:fail
pause
