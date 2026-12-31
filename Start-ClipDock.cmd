@echo off
setlocal
cd /d "%~dp0"
title ClipDock
if exist ".venv\Scripts\python.exe" goto packages
echo Setting up ClipDock for this folder...
where py >nul 2>&1
if errorlevel 1 goto fallback
py -3 -m venv .venv
if not errorlevel 1 goto packages
:fallback
python -m venv .venv
if errorlevel 1 goto missing
:packages
call ".venv\Scripts\activate.bat"
if exist ".venv\clipdock-ready" goto run
echo Installing the downloader, FFmpeg and Node.js. This may take a few minutes.
python -m pip install --only-binary=:all: -r windows.txt
if errorlevel 1 goto failed
python -c "import imageio_ffmpeg,shutil,sys; from pathlib import Path; shutil.copyfile(imageio_ffmpeg.get_ffmpeg_exe(),Path(sys.executable).with_name('ffmpeg.exe'))"
if errorlevel 1 goto failed
ffmpeg -version >nul
if errorlevel 1 goto failed
node --version
if errorlevel 1 goto failed
echo ready > .venv\clipdock-ready
:run
set "HOST=127.0.0.1"
set "PORT=8000"
echo Keep this window open while using ClipDock. Press Ctrl+C to stop.
python app.py --open
if errorlevel 1 goto failed
exit /b 0
:missing
echo Install 64-bit Python 3.12 from https://www.python.org/downloads/windows/ and try again.
:failed
echo ClipDock could not start. Check the error above and see README.md.
pause
exit /b 1
