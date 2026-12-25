#!/usr/bin/env bash
set -Eeuo pipefail

# 在生产服务器上通过 Docker 内的 MySQL 客户端做逻辑备份。
# 使用容器内保存的 root 密码，不在命令行/日志中暴露密码。

BACKUP_DIR="${BACKUP_DIR:-$HOME/impact-flow/backups}"
MYSQL_CONTAINER="${MYSQL_CONTAINER:-my-mysql}"
MYSQL_DATABASE="${MYSQL_DATABASE:-impact_flow}"
MYSQL_ROOT_PASSWORD_FILE="${MYSQL_ROOT_PASSWORD_FILE:-/run/secrets/mysql-root-password}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date +%Y%m%d%H%M%S)"
TARGET="$BACKUP_DIR/${MYSQL_DATABASE}-${STAMP}.sql.gz"
TMP="$TARGET.tmp"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
trap 'rm -f "$TMP"' EXIT

sudo docker exec "$MYSQL_CONTAINER" sh -c \
  "MYSQL_PWD=\$(cat '$MYSQL_ROOT_PASSWORD_FILE') exec mysqldump -uroot --single-transaction --routines --triggers --events --databases '$MYSQL_DATABASE'" \
  | gzip -9 > "$TMP"

gzip -t "$TMP"
chmod 600 "$TMP"
mv "$TMP" "$TARGET"
trap - EXIT

find "$BACKUP_DIR" -maxdepth 1 -type f -name "${MYSQL_DATABASE}-*.sql.gz" \
  -mtime "+$KEEP_DAYS" -delete

echo "[$(date '+%F %T')] backup created: $TARGET"
