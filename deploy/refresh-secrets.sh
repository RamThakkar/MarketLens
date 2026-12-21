#!/bin/bash
# Writes /opt/marketlens/.env (mode 600) from the Secrets Manager secret. Values never pass through a terminal or the repo.
# The secret is a JSON object whose keys are the variable names (see infra/README.md).
set -euo pipefail
SECRET_ID="${1:?usage: refresh-secrets.sh <secret-id>}"
umask 077
aws secretsmanager get-secret-value --secret-id "$SECRET_ID" --query SecretString --output text \
  | jq -r 'to_entries[] | "\(.key)=\(.value)"' > /opt/marketlens/.env.new
# Refuse to start with the placeholders Terraform created: a wrong database password or login hash would only fail later.
if grep -q '=CHANGE-ME$' /opt/marketlens/.env.new; then
  rm -f /opt/marketlens/.env.new
  echo "ERROR: the secret $SECRET_ID still has CHANGE-ME values. Set MARKETLENS_DB_PASSWORD and MARKETLENS_PASSWORD_HASH in AWS Secrets Manager, then run the deploy again." >&2
  exit 1
fi
# A "$" inside a value would be expanded by compose; the password hash from "caddy hash-password" contains them.
sed -i 's/\$/$$/g' /opt/marketlens/.env.new
mv /opt/marketlens/.env.new /opt/marketlens/.env
echo "Wrote /opt/marketlens/.env"
