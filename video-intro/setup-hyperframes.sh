#!/usr/bin/env bash
# Setup do HyperFrames na sua máquina (Mac/Linux; no Windows use WSL).
set -euo pipefail

echo "==> Node (precisa ser 22+)"
node -v | grep -qE '^v(2[2-9]|[3-9][0-9])' || { echo "Instale o Node 22+ (https://nodejs.org)"; exit 1; }

echo "==> FFmpeg"
if ! command -v ffmpeg >/dev/null; then
  if command -v brew >/dev/null; then brew install ffmpeg
  elif command -v apt-get >/dev/null; then sudo apt-get update && sudo apt-get install -y ffmpeg
  else echo "Instale o FFmpeg manualmente: https://ffmpeg.org/download.html"; exit 1; fi
fi

echo "==> CLI do HyperFrames (global)"
npm i -g hyperframes

echo "==> Skills para o Claude Code (global, em ~/.claude/skills)"
hyperframes skills update

echo "==> Diagnóstico"
hyperframes doctor || true
echo "Pronto. Reinicie o Claude Code para carregar as skills."
