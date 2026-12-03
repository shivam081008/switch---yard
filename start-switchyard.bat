@echo off
REM Switchyard - one-click Windows starter.
REM Creates a project virtual environment (.venv) on first run, installs
REM requirements.txt into that SAME Python, then starts the server with it.
REM This avoids the "ModuleNotFoundError: No module named 'slowapi'" error
REM caused by installing with one Python and running uvicorn with another.
setlocal
cd /d "%~dp0"

REM --- Find a Python launcher ---------------------------------------------
set "PY="
where py >nul 2>&1 && set "PY=py"
if not defined PY (
  where python >nul 2>&1 && set "PY=python"
)
if not defined PY (
  echo No Python found. Install Python 3.11+ from https://www.python.org/downloads/
  echo and tick "Add python.exe to PATH" during setup, then run this file again.
  pause
  exit /b 1
)

REM --- Create the virtual environment on first run -------------------------
if not exist ".venv\Scripts\python.exe" (
  echo Creating virtual environment (.venv) - first run only...
  %PY% -m venv .venv
  if errorlevel 1 (
    echo Failed to create .venv. Paste the error above into Muse.
    pause
    exit /b 1
  )
)

REM --- Install dependencies if slowapi (or anything) is missing ------------
".venv\Scripts\python.exe" -c "import slowapi" >nul 2>&1
if errorlevel 1 (
  echo Installing dependencies from requirements.txt...
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 (
    echo Install failed. Paste the red errors above into Muse.
    pause
    exit /b 1
  )
)

echo.
echo Starting Switchyard at http://127.0.0.1:8000 - keep this window open.
echo Press Ctrl+C to stop the server.
".venv\Scripts\python.exe" -m uvicorn backend.main:app --port 8000
if errorlevel 1 (
  echo.
  echo The server stopped with an error. Paste the text above into Muse.
  pause
)
