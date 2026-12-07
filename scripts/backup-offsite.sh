#!/usr/bin/env bash
# =============================================================================
# Copy this box's CRM backups to a second machine, so losing the box does not
# lose the backups with it (see docs/20-database-backups.md).
#
#   backup-offsite.sh           copy the newest local dump, if not there yet;
#                               copy uploaded files if the last copy is old
#   backup-offsite.sh --fresh   dump first, then copy both (used at boot)
#
# What lands on the other machine, under ~/tre-zotac-backups:
#   db/      the latest pg_dumpall dump only; older ones are deleted once a
#            newer one has arrived intact (history stays on this box)
#   files/   a mirror of the uploaded files (MinIO)
#
# The .env file is NOT copied. Health records in a dump can only be read with
# the HEALTH_ENCRYPTION_KEY held there.
# =============================================================================
set -euo pipefail
umask 077

REPO="${REPO:-$HOME/Desktop/gitrepo/tre-crm-tool}"
LOCAL="${BACKUP_DIR:-$HOME/tre-backups}"
DEST="${OFFSITE_HOST:-harsha@harsha-pc-ubuntu}"
RDIR="${OFFSITE_DIR:-tre-zotac-backups}" # relative to the remote home
STATE="${OFFSITE_STATE:-$HOME/tre-offsite}"
MIN_FREE_GB=8
FILES_EVERY_MIN=360

SSH_OPTS="-o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15"
remote() { ssh $SSH_OPTS "$DEST" "$@"; }
log() { echo "$(date '+%F %T') $*"; }
die() {
  log "ERROR: $*"
  exit 1
}

FRESH=0
[ "${1:-}" = "--fresh" ] && FRESH=1

mkdir -p "$STATE"
exec 9>"$STATE/lock"
flock -w 900 9 || die "another run is still going"

# After a boot, Postgres and the network can take minutes to come up.
tries=2
if [ "$FRESH" = 1 ]; then
  tries=30
  for _ in $(seq 60); do
    docker exec tre-postgres pg_isready -U postgres -q 2>/dev/null && break
    sleep 10
  done
  (cd "$REPO" && BACKUP_RETENTION_DAYS=3 ./scripts/backup-db.sh) ||
    log "ERROR: fresh dump failed, copying the newest existing one"
fi

reached=0
for _ in $(seq "$tries"); do
  if remote true 2>/dev/null; then
    reached=1
    break
  fi
  sleep 20
done
[ "$reached" = 1 ] || die "cannot reach $DEST, will try again on the next run"

remote "umask 077; mkdir -p $RDIR/db $RDIR/files && chmod 700 $RDIR"

free_gb() { remote "df -BG --output=avail $RDIR | tail -1 | tr -dc 0-9"; }

# --- database ----------------------------------------------------------------
newest=$(find "$LOCAL" -maxdepth 1 -name 'tre-backup-*.sql.gz' | sort | tail -1)
[ -n "$newest" ] || die "no local backup in $LOCAL"
name=$(basename "$newest")

if ! remote "test -f $RDIR/db/$name"; then
  gzip -t "$newest" || die "$name fails the gzip check, not copying it"
  free=$(free_gb)
  [ "$free" -ge "$MIN_FREE_GB" ] || die "only ${free}G free on $DEST, not copying"
  sum=$(sha256sum "$newest" | cut -d' ' -f1)
  rsync -e "ssh $SSH_OPTS" --timeout=120 "$newest" "$DEST:$RDIR/db/$name.part"
  copied=$(remote "sha256sum $RDIR/db/$name.part" | cut -d' ' -f1)
  [ "$sum" = "$copied" ] || die "$name arrived damaged"
  remote "mv $RDIR/db/$name.part $RDIR/db/$name"
  log "database copied: $name ($(du -h "$newest" | cut -f1))"

  # Only the latest is kept, and only now that it has arrived intact.
  remote "bash -s -- $RDIR/db $name" <<'PRUNE'
set -euo pipefail
cd "$1"
[ -s "$2" ] # never delete the others unless the one to keep is there
find . -maxdepth 1 \( -name 'tre-backup-*.sql.gz' -o -name '*.part' \) ! -name "$2" -delete
PRUNE
fi

# --- uploaded files ----------------------------------------------------------
stamp="$STATE/files.stamp"
if [ "$FRESH" = 1 ] || [ ! -f "$stamp" ] || [ -n "$(find "$stamp" -mmin "+$FILES_EVERY_MIN")" ]; then
  free=$(free_gb)
  [ "$free" -ge "$MIN_FREE_GB" ] || die "only ${free}G free on $DEST, not copying files"
  rm -rf "$STATE/staging"
  docker cp tre-minio:/data/. "$STATE/staging" || die "could not read the uploaded files"
  count=$(find "$STATE/staging" -type f | wc -l)
  [ "$count" -gt 0 ] || die "no uploaded files found, leaving the other copy alone"
  # --max-delete: if files vanish wholesale here, do not repeat that over there.
  rsync -a -e "ssh $SSH_OPTS" --timeout=300 --delete --max-delete=500 \
    --chmod=D700,F600 "$STATE/staging/" "$DEST:$RDIR/files/"
  rm -rf "$STATE/staging"
  touch "$stamp"
  log "uploaded files copied: $count files"
fi
