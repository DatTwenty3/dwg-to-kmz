@echo off
rem Dung server dev (Next.js) va tu mo trinh duyet de test. Dong cua so nay de tat server.
rem Phan viec nam trong scripts\chay-web.ps1 (kiem tra Node, npm install, cong, server cu, mo trinh duyet).
setlocal
cd /d "%~dp0"
title LEDAT-GIS dev server

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\chay-web.ps1"
if errorlevel 1 (
  echo.
  echo Co loi - xem thong bao o tren.
  pause
)
endlocal
