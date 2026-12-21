#!/bin/bash
# Nightly: dump Postgres and copy it to the private backup bucket. Run by cron (installed by cloud-init).
set -euo pipefail
BUCKET="$(cat /opt/marketlens/backup-bucket)"
STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
cd /opt/marketlens
docker compose exec -T db pg_dump -U marketlens -d marketlens --format=custom \
  | aws s3 cp - "s3://${BUCKET}/postgres/marketlens-${STAMP}.dump" --sse aws:kms
echo "Backup ${STAMP} uploaded."
