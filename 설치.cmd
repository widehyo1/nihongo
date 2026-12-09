@echo off
rem Nihongo installer for Windows: double-click this file. See README.md
title Nihongo
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\windows\setup.ps1" %*
if errorlevel 1 pause
