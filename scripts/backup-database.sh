#!/usr/bin/env bash
# Copies the production database to a private Backblaze B2 bucket. Run nightly by
# .github/workflows/backup-database.yml; see "Database backups" in DEPLOYMENT.md.
#
# Each copy is restored into a throwaway database before it is uploaded: a backup nobody has ever
# restored is a guess. The repository is public and so are these logs, so nothing about the data is
# printed, row counts included.
set -euo pipefail

for name in BACKUP_DATABASE_URL BACKUP_S3_ENDPOINT BACKUP_S3_BUCKET AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
  if [ -z "${!name:-}" ]; then
    echo "Missing $name" >&2
    exit 1
  fi
done

# pg_dump needs Neon's direct address; the dashboard hands out the pooled one by default.
export SOURCE_URL="${BACKUP_DATABASE_URL/-pooler./.}"
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$SOURCE_URL"; fi

work=$(mktemp -d)
restored="meetingpnt-restore-check-$$"
trap 'docker rm -f "$restored" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

# Dump and restore with the server's own major version. The dump uses the official image, which gets
# minor releases promptly: a pg_dump older than Neon's server can write settings nothing else accepts
# (`pg_attver`, November 2026). The restore uses the PostGIS image, because the data needs PostGIS.
major=$(docker run --rm -e SOURCE_URL postgres:17 \
  sh -c 'psql "$SOURCE_URL" -XAtc "show server_version_num"' | tr -d '\r')
case "$major" in
  16????) dump_image=postgres:16 image=postgis/postgis:16-3.5 ;;
  17????) dump_image=postgres:17 image=postgis/postgis:17-3.5 ;;
  18????) dump_image=postgres:18 image=postgis/postgis:18-3.6 ;;
  *) echo "No image chosen for Postgres $major; add one to this script" >&2; exit 1 ;;
esac

file="meetingpnt-$(date -u +%Y-%m-%dT%H%MZ).dump"
echo "Dumping with $dump_image"
docker run --rm -e SOURCE_URL "$dump_image" \
  sh -c 'pg_dump "$SOURCE_URL" --format=custom --no-owner --no-privileges' > "$work/$file"

echo "Restoring it into a throwaway database"
docker run -d --name "$restored" -e POSTGRES_PASSWORD=throwaway "$image" >/dev/null
ready=no
for _ in $(seq 1 45); do
  # Over TCP: the image's first, temporary server answers only on its socket.
  if docker exec "$restored" pg_isready -q -h 127.0.0.1 -U postgres; then ready=yes; break; fi
  sleep 1
done
[ "$ready" = yes ] || { echo "The throwaway database did not start" >&2; exit 1; }
docker exec "$restored" createdb -U postgres -T template0 check_restore
docker exec -i "$restored" pg_restore -U postgres -d check_restore \
  --no-owner --no-privileges --exit-on-error < "$work/$file"
sound=$(docker exec "$restored" psql -U postgres -d check_restore -XAtc \
  'select exists(select 1 from users) and exists(select 1 from _prisma_migrations where finished_at is not null)' | tr -d '\r')
[ "$sound" = t ] || { echo "The restored copy has no users or no migrations; not uploading" >&2; exit 1; }

echo "Uploading $file"
# B2 rejects the extra checksums newer AWS clients add by default.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
export AWS_DEFAULT_REGION="${BACKUP_S3_REGION:-us-east-1}"
aws s3 cp "$work/$file" "s3://$BACKUP_S3_BUCKET/$file" --endpoint-url "$BACKUP_S3_ENDPOINT" --only-show-errors
echo "Done"
