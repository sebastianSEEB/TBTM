@echo off
cd /d "%~dp0.."
title Minutt collector
if not exist .venv\Scripts\python.exe (
  py -3 -m venv .venv || (echo Install Python from python.org first. & pause & exit /b 1)
)
.venv\Scripts\python -m pip install -q -r collector\requirements.txt
.venv\Scripts\python pc\run.py
pause
