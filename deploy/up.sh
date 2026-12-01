#!/usr/bin/env bash
# Sobe a stack completa: rede, Chatwoot (com preparo do banco), OpenProject e Caddy (HTTPS).
# Pré-requisitos: Docker + plugin compose, ./generate-secrets.sh já executado, DNS apontando para este servidor.
# Uso:  ./up.sh            (tudo)
#       ./up.sh --sem-https (não sobe o Caddy: acesse por 127.0.0.1:3000 e :8080)
set -euo pipefail
cd "$(dirname "$0")"

for d in chatwoot openproject; do
  [ -f "$d/.env" ] || { echo "Falta $d/.env — rode ./generate-secrets.sh primeiro"; exit 1; }
done

docker network inspect proxy >/dev/null 2>&1 || docker network create proxy

echo "==> Chatwoot: banco e cache"
docker compose -f chatwoot/docker-compose.yml up -d postgres redis
echo "==> Chatwoot: preparando o banco (cria o schema na primeira vez, migra nas seguintes)"
docker compose -f chatwoot/docker-compose.yml run --rm rails bundle exec rails db:chatwoot_prepare
echo "==> Chatwoot: aplicação"
docker compose -f chatwoot/docker-compose.yml up -d rails sidekiq

echo "==> OpenProject (a primeira subida leva alguns minutos)"
docker compose -f openproject/docker-compose.yml up -d

if [ "${1:-}" != "--sem-https" ]; then
  [ -f caddy/.env ] || { echo "Falta caddy/.env"; exit 1; }
  echo "==> Caddy (HTTPS)"
  docker compose -f caddy/docker-compose.yml up -d
fi

echo
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
