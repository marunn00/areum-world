#!/bin/bash
set -e
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls -1 "$HOME/.nvm/versions/node" 2>/dev/null | tail -1)/bin:$PATH"

clear
echo "=========================================="
echo "  아름다운 세상 · AI 연결 도우미 켜는 중"
echo "=========================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js가 설치되어 있지 않아요."
  echo "https://nodejs.org 에서 설치한 뒤 다시 더블클릭해 주세요."
  read -r -p "엔터를 누르면 닫혀요..."
  exit 1
fi

if curl -fsS http://127.0.0.1:8787/api/health >/dev/null 2>&1; then
  echo "연결 도우미가 이미 켜져 있어요!"
  echo "웹 앱 화면으로 돌아가서 '자동으로 연결하기' 버튼을 눌러 주세요."
  echo ""
  read -r -p "엔터를 누르면 닫혀요..."
  exit 0
fi

echo "연결 도우미가 켜졌어요!"
echo "이 창을 켜 둔 채로 웹 앱으로 돌아가면 화면이 자동으로 바뀌어요."
echo "(끝내려면 이 창을 닫거나 Ctrl+C를 누르세요.)"
echo ""
exec node worker/local-server.mjs
