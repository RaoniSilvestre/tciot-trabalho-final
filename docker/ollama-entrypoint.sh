#!/bin/sh
set -e

ollama serve &
pid=$!

trap 'kill -TERM "$pid" 2>/dev/null; wait "$pid"; exit 0' TERM INT

# Espera o servidor responder antes de pedir o modelo.
until ollama list >/dev/null 2>&1; do
  sleep 1
done

# Idempotente: se o modelo ja existe no volume, retorna rapido.
ollama pull "${LLM_MODEL:-qwen2.5:1.5b}"

wait "$pid"
