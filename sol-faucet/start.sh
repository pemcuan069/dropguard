#!/bin/bash
# Menyalakan layanan pendanaan SOL burner DropGuard di Codespace ini.
# Dipakai juga untuk menyalakan lagi kalau Codespace mati / restart.
set -e
cd "$(dirname "$0")/.."
KEYFILE="${SOL_FUNDER_KEYFILE:-/workspaces/makefun-work/dropguard-practice/devnet-wallet.json}"
if [ ! -f "$KEYFILE" ]; then echo "Kunci dompet latihan tidak ditemukan: $KEYFILE"; exit 1; fi
if pgrep -f "sol-faucet/server.cjs" >/dev/null; then echo "sol-faucet sudah berjalan"; exit 0; fi
export SOL_FUNDER_KEYFILE="$KEYFILE"
export PORT="${PORT:-8787}"
export NODE_PATH="/workspaces/makefun-work/dropguard-practice/node_modules"
nohup node sol-faucet/server.cjs > sol-faucet/sol-faucet.log 2>&1 &
echo "sol-faucet PID $! di port $PORT (log: sol-faucet/sol-faucet.log)"
sleep 2
curl -s "http://localhost:$PORT/health" || true
