#!/bin/zsh
cd "$(dirname "$0")" || exit 1

echo "Iniciando Semáforo Huidu en modo producción local..."
PIDS=$(lsof -ti :3000 2>/dev/null)
if [ -n "$PIDS" ]; then
  kill $PIDS 2>/dev/null || true
  sleep 0.5
fi

(sleep 1.5 && open "http://localhost:3000") &
NODE_ENV=production npm start
