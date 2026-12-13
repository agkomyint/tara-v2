#!/usr/bin/env bash
# Database backups for the Postgres on this machine (--profile db), run from /opt/tara.
#
#   ./backup.sh            dump now: keep it in backups/ (the last 7) and, with backup.env, copy it to R2
#   ./backup.sh verify     restore the newest dump into a throwaway Postgres and count what came back
#   ./backup.sh install    run the dump every night at 03:00 UTC (cron; safe to run again)
#   ./backup.sh restore F  put dump F back into the live database: stops nothing, ask before doing this
#
# backup.env (written by the deploy from the beta environment's BACKUP_* secrets, kept away from the core):
#   BACKUP_R2_ACCOUNT_ID, BACKUP_R2_ACCESS_KEY_ID, BACKUP_R2_SECRET_ACCESS_KEY, BACKUP_R2_BUCKET
# R2 keeps each copy 30 days (a lifecycle rule on the bucket), so a key that can only write is enough.
set -euo pipefail
cd "$(dirname "$0")"

KEEP=7
mkdir -p backups
pg() { local svc=$1; shift; docker compose -f compose.yml --env-file .env --profile db exec -T "$svc" "$@"; }
db() { pg db "$@"; }
db_up() { [ -n "$(docker compose -f compose.yml --env-file .env --profile db ps -q "$1" 2>/dev/null)" ]; }
log() { echo "$(date -u +%FT%TZ) $*" | tee -a backups/backup.log; }
newest() { ls -1t backups/tara-*.dump 2>/dev/null | head -1; }

r2() {
  [ -f backup.env ] || return 1
  set -a; . ./backup.env; set +a
  [ -n "${BACKUP_R2_ACCESS_KEY_ID:-}" ] && [ -n "${BACKUP_R2_SECRET_ACCESS_KEY:-}" ] || return 1
  docker run --rm -v "$PWD/backups:/backups:ro" \
    -e AWS_ACCESS_KEY_ID="$BACKUP_R2_ACCESS_KEY_ID" -e AWS_SECRET_ACCESS_KEY="$BACKUP_R2_SECRET_ACCESS_KEY" \
    -e AWS_DEFAULT_REGION=auto amazon/aws-cli --only-show-errors \
    --endpoint-url "https://${BACKUP_R2_ACCOUNT_ID}.r2.cloudflarestorage.com" "$@"
}

case "${1:-dump}" in
  dump)
    # Tara's database, then each app's own database in the second Postgres (appdb), each as its own file.
    for target in db:tara appdb:lsi appdb:argus; do
      svc=${target%%:*} name=${target#*:}
      [ "$svc" = db ] || db_up appdb || continue
      file="backups/$name-$(date -u +%Y%m%d-%H%M).dump"
      # Custom format: compressed, and pg_restore can check it and restore one table if needed.
      # < /dev/null: exec reads stdin, and run from a script piped in (the deploy) it would eat the rest of it.
      if ! pg "$svc" pg_dump -U tara -Fc "$name" < /dev/null > "$file.part"; then
        rm -f "$file.part"; log "NOT dumped $name"; [ "$name" = tara ] && exit 1; continue
      fi
      pg "$svc" pg_restore --list < "$file.part" > /dev/null # a dump that cannot be read is not a backup
      mv "$file.part" "$file"
      chmod 600 "$file"
      log "dumped $(basename "$file") ($(du -h "$file" | cut -f1))"
      if r2 s3 cp "/backups/$(basename "$file")" "s3://${BACKUP_R2_BUCKET:-tara-v2-backups}/${BACKUP_R2_PREFIX:-beta}/$(basename "$file")"; then
        log "copied to R2"
      else
        log "NOT copied to R2 (no backup.env, or the copy failed): this dump is only on this machine"
      fi
      ls -1t backups/"$name"-*.dump | tail -n +$((KEEP + 1)) | xargs -r rm -f
    done
    ;;
  verify)
    file=$(newest); [ -n "$file" ] || { echo "no dump yet"; exit 1; }
    name=tara-restore-check
    docker rm -f "$name" >/dev/null 2>&1 || true
    docker run -d --name "$name" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null
    trap 'docker rm -f "$name" >/dev/null' EXIT
    until docker exec "$name" pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
    sleep 2
    docker exec -i "$name" pg_restore -U postgres -d postgres --no-owner --no-privileges < "$file"
    counts=$(docker exec "$name" psql -U postgres -At -c \
      "select 'accounts ' || count(*) from public.\"user\" union all select 'chats ' || count(*) from core.chat union all select 'ledger rows ' || count(*) from core.ledger")
    log "verified $(basename "$file"): $(echo $counts)"
    ;;
  install)
    chmod +x "$PWD/backup.sh"
    line="0 3 * * * $PWD/backup.sh >> $PWD/backups/cron.log 2>&1"
    { crontab -l 2>/dev/null | grep -v '/backup.sh' || true; echo "$line"; } | crontab -
    echo "nightly backup at 03:00 UTC"
    ;;
  restore)
    file=${2:?usage: $0 restore backups/tara-....dump}
    echo "Restoring $file over the live database in 10 seconds (Ctrl+C to stop)..."; sleep 10
    db pg_restore -U tara -d tara --clean --if-exists --no-owner < "$file"
    log "restored $(basename "$file")"
    ;;
  *) echo "usage: $0 [dump|verify|install|restore FILE]"; exit 2 ;;
esac
