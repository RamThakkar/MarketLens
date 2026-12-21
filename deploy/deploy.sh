#!/bin/bash
# Manual alternative to the Deploy workflow, run from your own computer in the repository root with AWS credentials:
#   deploy/deploy.sh <instance-id> <release-bucket>
set -euo pipefail
INSTANCE="${1:?instance id}"; BUCKET="${2:?release bucket}"
TAR="marketlens-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
tar --exclude=frontend/data --exclude=data --exclude=bin --exclude=obj --exclude=.git --exclude=.env -czf "/tmp/$TAR" .
aws s3 cp "/tmp/$TAR" "s3://$BUCKET/releases/$TAR" --sse aws:kms
rm "/tmp/$TAR"
aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript --comment "MarketLens deploy $TAR" \
  --parameters "commands=['set -euo pipefail','rm -rf /opt/marketlens/src && mkdir -p /opt/marketlens/src','aws s3 cp s3://$BUCKET/releases/$TAR - | tar -xz -C /opt/marketlens/src','bash /opt/marketlens/src/deploy/remote-deploy.sh']" \
  --query "Command.CommandId" --output text
echo "Sent. Watch it:  aws ssm list-command-invocations --command-id <id> --details"
