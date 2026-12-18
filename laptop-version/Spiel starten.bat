@echo off
chcp 65001 >nul
title Schaetz-Poker
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Python fehlt. Bitte von https://www.python.org/downloads/ installieren
  echo   und beim Installieren "Add python.exe to PATH" anhaken.
  echo.
  pause
  exit /b
)
python server.py %*
pause
