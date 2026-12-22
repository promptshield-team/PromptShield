#!/bin/sh
# Starts Ollama for PromptShield: reachable only from this computer, cloud features off, one
# model in memory at a time. Downloads Gemma 4 E2B (about 7.5 GB) the first time.
set -eu
command -v ollama >/dev/null || { echo "Install Ollama first: brew install ollama"; exit 1; }

export OLLAMA_HOST=127.0.0.1:11434 OLLAMA_NO_CLOUD=1 OLLAMA_MAX_LOADED_MODELS=1
export OLLAMA_FLASH_ATTENTION=1 OLLAMA_KV_CACHE_TYPE=q8_0

if curl -fsS -m 2 http://$OLLAMA_HOST/api/version >/dev/null 2>&1; then
  echo "Ollama is already running."
  ollama list | grep -q '^gemma4' || ollama pull gemma4:e2b
  exit 0
fi
ollama serve &
server=$!
trap 'kill $server 2>/dev/null' INT TERM
until curl -fsS -m 2 http://$OLLAMA_HOST/api/version >/dev/null 2>&1; do sleep 1; done
ollama list | grep -q '^gemma4' || ollama pull gemma4:e2b
echo "Local AI is ready. Keep this window open. Press Ctrl+C to stop it."
wait $server
