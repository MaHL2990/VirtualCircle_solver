@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  uv venv --python 3.13 .venv || goto error
  uv pip install --python .venv\Scripts\python.exe -r requirements.txt || goto error
)
".venv\Scripts\python.exe" app.py
if not errorlevel 1 exit /b
:error
pause
