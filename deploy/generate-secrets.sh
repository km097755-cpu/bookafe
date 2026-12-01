#!/usr/bin/env bash
# Gera os arquivos .env de cada serviço a partir dos .env.example, com segredos aleatórios.
# Uso:  ./generate-secrets.sh <dominio-chatwoot> <dominio-openproject> <email-letsencrypt>
# Ex.:  ./generate-secrets.sh atendimento.minhaloja.com.br projetos.minhaloja.com.br eu@minhaloja.com.br
# Nunca sobrescreve um .env existente: trocar SECRET_KEY_BASE invalida sessões e dados criptografados.
set -euo pipefail
cd "$(dirname "$0")"

CW_DOMAIN="${1:-}"; OP_DOMAIN="${2:-}"; EMAIL="${3:-}"
rand() { openssl rand -hex "$1"; }
setkv() { # arquivo chave valor  (valor pode ter qualquer caractere exceto newline)
  local f="$1" k="$2" v="$3"
  K="$k" V="$v" python3 - "$f" <<'PY'
import os, sys, re
f, k, v = sys.argv[1], os.environ["K"], os.environ["V"]
lines = open(f).read().splitlines()
out, done = [], False
for l in lines:
    if re.match(rf"^{re.escape(k)}=", l):
        out.append(f"{k}={v}"); done = True
    else:
        out.append(l)
if not done: out.append(f"{k}={v}")
open(f, "w").write("\n".join(out) + "\n")
PY
}
make_env() { # pasta
  if [ -f "$1/.env" ]; then echo "= $1/.env já existe, mantido"; return 1; fi
  cp "$1/.env.example" "$1/.env"; chmod 600 "$1/.env"; echo "+ $1/.env criado"
}

if make_env chatwoot; then
  PG=$(rand 16); RD=$(rand 16)
  setkv chatwoot/.env SECRET_KEY_BASE "$(rand 64)"
  setkv chatwoot/.env POSTGRES_PASSWORD "$PG"
  setkv chatwoot/.env REDIS_PASSWORD "$RD"
  setkv chatwoot/.env REDIS_URL "redis://:${RD}@redis:6379"
  [ -n "$CW_DOMAIN" ] && setkv chatwoot/.env FRONTEND_URL "https://${CW_DOMAIN}" && setkv chatwoot/.env FORCE_SSL false
fi
if make_env openproject; then
  setkv openproject/.env SECRET_KEY_BASE "$(rand 64)"
  [ -n "$OP_DOMAIN" ] && setkv openproject/.env OPENPROJECT_HOST__NAME "$OP_DOMAIN"
fi
if make_env caddy; then
  [ -n "$CW_DOMAIN" ] && setkv caddy/.env CHATWOOT_DOMAIN "$CW_DOMAIN"
  [ -n "$OP_DOMAIN" ] && setkv caddy/.env OPENPROJECT_DOMAIN "$OP_DOMAIN"
  [ -n "$EMAIL" ] && setkv caddy/.env ACME_EMAIL "$EMAIL"
fi

if [ -f backup.env ]; then echo "= backup.env já existe, mantido"; else
  cp backup.env.example backup.env; chmod 600 backup.env
  setkv backup.env BACKUP_PASSPHRASE "$(rand 24)"
  echo "+ backup.env criado (senha de criptografia dos backups — guarde-a FORA do servidor)"
fi

if [ -z "$CW_DOMAIN$OP_DOMAIN$EMAIL" ]; then
  echo "! Sem domínios informados: edite FRONTEND_URL (chatwoot), OPENPROJECT_HOST__NAME (openproject) e caddy/.env."
fi
echo "Pronto. Guarde os .env e a BACKUP_PASSPHRASE (backup.env) em um cofre de senhas: sem eles os dados não são recuperáveis."
