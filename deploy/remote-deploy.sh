#!/bin/bash
# Runs ON THE SERVER (sent through SSM by the Deploy workflow or deploy.sh) after the release tarball is unpacked
# into /opt/marketlens/src. Builds the image, restarts the stack and checks it is healthy.
set -euo pipefail
SRC=/opt/marketlens/src
cd "$SRC"
cp deploy/docker-compose.yml deploy/Caddyfile deploy/backup.sh deploy/refresh-secrets.sh deploy/load-archive.sh /opt/marketlens/
chmod +x /opt/marketlens/*.sh
/opt/marketlens/refresh-secrets.sh marketlens/app
docker build -f deploy/Dockerfile.api -t marketlens-api:latest .
cd /opt/marketlens
docker compose up -d --remove-orphans
for i in $(seq 1 30); do
  if docker compose exec -T caddy wget -qO- http://api:8080/api/health 2>/dev/null | grep -q '"ok"'; then
    echo "API healthy."; docker compose ps; exit 0
  fi
  sleep 5
done
echo "API did not become healthy:"; docker compose logs --tail 60 api; exit 1
