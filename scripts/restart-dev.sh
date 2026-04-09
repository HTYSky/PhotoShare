#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
LOG_DIR="$ROOT_DIR/.runlogs"

mkdir -p "$LOG_DIR"

echo "[1/5] 停止旧进程..."
pkill -f "uvicorn app.main:app" 2>/dev/null || true
pkill -f "vite" 2>/dev/null || true
sleep 1

echo "[2/5] 启动后端..."
(
  cd "$BACKEND_DIR"
  source .venv/bin/activate
  nohup uvicorn app.main:app --reload --host 0.0.0.0 --port 8000 >"$LOG_DIR/backend.log" 2>&1 &
)

echo "[3/5] 启动前端..."
(
  cd "$FRONTEND_DIR"
  nohup npm run dev -- --host 0.0.0.0 --port 5173 >"$LOG_DIR/frontend.log" 2>&1 &
)

echo "[4/5] 等待服务就绪..."
sleep 2

echo "[5/5] 完成"
echo "后端: http://127.0.0.1:8000"
echo "前端: http://127.0.0.1:5173"
echo "日志: $LOG_DIR/backend.log / $LOG_DIR/frontend.log"
