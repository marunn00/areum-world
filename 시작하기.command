#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "=========================================="
echo "  아름다운 세상 v3 · 분리배출 도우미 실행"
echo "=========================================="
echo ""

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[안내] Node.js가 설치되어 있지 않습니다."
  echo "1) https://nodejs.org 에서 LTS 버전을 설치해 주세요."
  echo "2) 설치 후 이 파일(시작하기.command)을 다시 더블클릭하면 바로 열립니다."
  read -r -p "엔터를 누르면 창이 닫힙니다..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[1/2] 처음 실행이라 필요한 패키지를 설치합니다 (약 10~30초)..."
  npm ci || npm install
fi

echo "[2/2] 앱 서버를 시작합니다. 브라우저가 자동으로 열립니다."
echo "      종료하려면 이 창에서 Ctrl + C 를 누르세요."
echo ""
npm start
