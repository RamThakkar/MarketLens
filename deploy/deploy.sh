#!/bin/bash
# Run from your own computer, in the repository root, with AWS credentials for the account.
#   deploy/deploy.sh <instance-id> <release-bucket>
# Packs the working tree, uploads it to the private bucket, and tells the server (through SSM, no SSH) to build and restart.
set -euo pipefail
INSTANCE="${1:?instance id}"; BUCKET="${2:?release bucket}"
TAR="marketlens-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
# Exclude your local data archive and build output: the server loads its own.
tar --exclude=frontend/data --exclude=data --exclude=bin --exclude=obj --exclude=.git --exclude=.env -czf "/tmp/$TAR" .
aws s3 cp "/tmp/$TAR" "s3://$BUCKET/releases/$TAR" --sse aws:kms
rm "/tmp/$TAR"
aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript \
  --comment "MarketLens deploy $TAR" \
  --parameters "commands=[
    'set -euo pipefail',
    'mkdir -p /opt/marketlens/src && cd /opt/marketlens/src && rm -rf ./*',
    'aws s3 cp s3://$BUCKET/releases/$TAR - | tar -xz',
    'cp deploy/docker-compose.yml deploy/Caddyfile deploy/backup.sh deploy/refresh-secrets.sh deploy/load-archive.sh /opt/marketlens/ && chmod +x /opt/marketlens/*.sh',
    '/opt/marketlens/refresh-secrets.sh marketlens/app',
    'docker build -f deploy/Dockerfile.api -t marketlens-api:latest .',
    'cd /opt/marketlens && docker compose up -d --remove-orphans',
    'docker compose ps'
  ]" --query "Command.CommandId" --output text
echo "Sent. Watch it:  aws ssm list-command-invocations --command-id <id> --details"
