@echo off
rem BRETLER - update the offline copy on this drive (needs internet). Double-click to run.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-forum.ps1"
if errorlevel 1 (echo. & echo Update failed - check the internet connection and try again. & pause)
