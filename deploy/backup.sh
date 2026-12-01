#!/usr/bin/env bash
# Backup completo da stack: banco e anexos do Chatwoot, volumes do OpenProject e os arquivos .env.
# Gera UM arquivo  backups/deploy-backup-AAAA-MM-DD_HHMMSS.tar[.gpg], verifica, aplica retenção e (opcional) envia à nuvem.
#
# Uso:  ./backup.sh            backup + envio (se RCLONE_REMOTE estiver definido)
#       ./backup.sh --local    só guarda no servidor
# Agende:  0 3 * * *  /caminho/para/deploy/backup.sh >> /var/log/deploy-backup.log 2>&1
#
# ATENÇÃO: o OpenProject é PARADO durante a cópia dos volumes (poucos segundos a 1 minuto) para o banco
# embutido ficar consistente. Chatwoot continua no ar.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"

ONLY_LOCAL=0
case "${1:-}" in
  --local) ONLY_LOCAL=1 ;;
  "" ) ;;
  *) echo "Uso: $0 [--local]"; exit 2 ;;
esac

[ -f backup.env ] && { set -a; . ./backup.env; set +a; }
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
case "$BACKUP_DIR" in /*) ;; *) BACKUP_DIR="$ROOT/${BACKUP_DIR#./}" ;; esac
RETENTION_DAYS="${RETENTION_DAYS:-7}"
REMOTE_RETENTION_DAYS="${REMOTE_RETENTION_DAYS:-30}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"
BACKUP_PASSPHRASE="${BACKUP_PASSPHRASE:-}"
[ "$BACKUP_PASSPHRASE" = "__GERAR__" ] && BACKUP_PASSPHRASE=""

log() { echo "[$(date '+%F %T')] $*"; }
die() { log "ERRO: $*"; exit 1; }

command -v docker >/dev/null || die "docker não encontrado"
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || die "outro backup já está em execução"

TS="$(date +%F_%H%M%S)"
STAGE="$(mktemp -d "$BACKUP_DIR/.stage-XXXXXX")"
OP_STOPPED=0
cleanup() {
  local rc=$?
  if [ "$OP_STOPPED" = 1 ]; then
    log "religando o OpenProject"
    docker compose -f openproject/docker-compose.yml start >/dev/null 2>&1 || log "ATENÇÃO: religue manualmente: docker compose -f openproject/docker-compose.yml start"
  fi
  rm -rf "$STAGE"
  [ $rc -ne 0 ] && log "backup FALHOU (código $rc)"
  exit $rc
}
trap cleanup EXIT

# Imagem usada só para ler os volumes (tem tar; não tem gzip, por isso comprimimos no host)
img_of() { grep -m1 -E '^\s*image:' "$1" | awk '{print $2}'; }
CW_IMG="$(img_of chatwoot/docker-compose.yml)"
OP_IMG="$(img_of openproject/docker-compose.yml)"
tar_volume() { # volume imagem destino.tar.gz
  docker volume inspect "$1" >/dev/null 2>&1 || die "volume $1 não existe (a stack já foi iniciada?)"
  docker run --rm --entrypoint tar -v "$1":/d:ro "$2" cf - -C /d . | gzip > "$3"
}

# 1) Chatwoot: banco
log "Chatwoot: dump do banco"
docker compose -f chatwoot/docker-compose.yml exec -T postgres \
  pg_dump -U postgres --clean --if-exists chatwoot_production | gzip > "$STAGE/chatwoot-db.sql.gz"
[ "$(gzip -dc "$STAGE/chatwoot-db.sql.gz" | head -c 100 | wc -c)" -gt 50 ] || die "dump do Chatwoot veio vazio"

# 2) Chatwoot: anexos
log "Chatwoot: arquivos enviados"
tar_volume chatwoot_storage_data "$CW_IMG" "$STAGE/chatwoot-storage.tar.gz"

# 3) OpenProject: parar, copiar os volumes, religar
log "OpenProject: parando para copiar com consistência"
docker compose -f openproject/docker-compose.yml stop >/dev/null
OP_STOPPED=1
tar_volume openproject_pgdata "$OP_IMG" "$STAGE/openproject-pgdata.tar.gz"
tar_volume openproject_assets "$OP_IMG" "$STAGE/openproject-assets.tar.gz"
docker compose -f openproject/docker-compose.yml start >/dev/null
OP_STOPPED=0
log "OpenProject: religado"

# 4) Segredos (.env) — só entram em pacote protegido por permissão 600 e, na nuvem, sempre criptografado
ENVS=()
for f in chatwoot/.env openproject/.env caddy/.env backup.env; do [ -f "$f" ] && ENVS+=("$f"); done
tar czf "$STAGE/envs.tar.gz" "${ENVS[@]}"

# 5) Manifesto e pacote único
( cd "$STAGE" && sha256sum ./*.gz > MANIFEST.sha256 )
{ echo "criado_em=$TS"; echo "chatwoot_imagem=$CW_IMG"; echo "openproject_imagem=$OP_IMG"; } > "$STAGE/INFO.txt"
OUT="$BACKUP_DIR/deploy-backup-$TS.tar"
tar cf "$OUT" -C "$STAGE" .
if [ -n "$BACKUP_PASSPHRASE" ]; then
  log "criptografando (GPG AES-256)"
  gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 \
      -o "$OUT.gpg" "$OUT" 3<<<"$BACKUP_PASSPHRASE"
  rm -f "$OUT"; OUT="$OUT.gpg"
  gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt "$OUT" 3<<<"$BACKUP_PASSPHRASE" | tar tf - >/dev/null \
    || die "verificação do pacote criptografado falhou"
else
  tar tf "$OUT" >/dev/null || die "verificação do pacote falhou"
  log "AVISO: BACKUP_PASSPHRASE vazio — pacote sem criptografia (contém os .env). Guardado só no servidor, permissão 600."
fi
chmod 600 "$OUT"
log "pronto: $OUT ($(du -h "$OUT" | cut -f1))"

# 6) Retenção local
find "$BACKUP_DIR" -maxdepth 1 -name 'deploy-backup-*' -mtime +"$RETENTION_DAYS" -print -delete | sed 's/^/removido (local): /' || true

# 7) Nuvem
if [ "$ONLY_LOCAL" = 0 ] && [ -n "$RCLONE_REMOTE" ]; then
  [ -n "$BACKUP_PASSPHRASE" ] || die "envio à nuvem recusado: defina BACKUP_PASSPHRASE (o pacote contém segredos). O backup local foi criado."
  rc() { # roda o rclone do host ou, se não houver, o do container
    if command -v rclone >/dev/null; then rclone "$@"; else
      local envs=(); while IFS= read -r v; do envs+=(-e "$v"); done < <(env | grep -o '^RCLONE_[A-Za-z0-9_]*' || true)
      docker run --rm "${envs[@]}" -v "$BACKUP_DIR":/data rclone/rclone:latest "$@"
    fi
  }
  src="$OUT"; command -v rclone >/dev/null || src="/data/$(basename "$OUT")"
  log "enviando para $RCLONE_REMOTE"
  rc copy "$src" "$RCLONE_REMOTE" --immutable
  rc ls "$RCLONE_REMOTE" | grep -q "$(basename "$OUT")" || die "arquivo não apareceu no destino após o envio"
  log "enviado e conferido na nuvem"
  rc delete "$RCLONE_REMOTE" --min-age "${REMOTE_RETENTION_DAYS}d" --include 'deploy-backup-*' >/dev/null 2>&1 || log "AVISO: limpeza remota falhou"
elif [ "$ONLY_LOCAL" = 0 ]; then
  log "RCLONE_REMOTE vazio: backup mantido só no servidor. Um disco que falha leva o backup junto."
fi
log "concluído"
