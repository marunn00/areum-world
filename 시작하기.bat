@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ==========================================
echo   아름다운 세상 v3 · 분리배출 도우미 실행
echo ==========================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [안내] Node.js가 설치되어 있지 않습니다.
  echo 1. https://nodejs.org 에서 LTS 버전을 설치해 주세요.
  echo 2. 설치 후 이 파일(시작하기.bat)을 다시 더블클릭하면 바로 열립니다.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] 처음 실행이라 필요한 패키지를 설치합니다 (약 10~30초)...
  call npm ci || call npm install
  if errorlevel 1 (
    echo [오류] 패키지 설치에 실패했습니다. 네트워크 연결을 확인해 주세요.
    pause
    exit /b 1
  )
)

echo [2/2] 앱 서버를 시작합니다. 브라우저가 자동으로 열립니다.
echo       종료하려면 이 창에서 Ctrl + C 를 누르세요.
echo.
call npm start
pause
