#!/bin/bash
# Writes /opt/marketlens/.env (mode 600) from the Secrets Manager secret. Values never pass through a terminal or the repo.
# The secret is a JSON object whose keys are the variable names (see infra/README.md).
# For the login you can set MARKETLENS_PASSWORD (plain text); this script turns it into the bcrypt hash Caddy needs and
# the plain text never reaches the .env file.
set -euo pipefail
SECRET_ID="${1:?usage: refresh-secrets.sh <secret-id>}"
umask 077
JSON="$(aws secretsmanager get-secret-value --secret-id "$SECRET_ID" --query SecretString --output text)"

PW="$(printf '%s' "$JSON" | jq -r '.MARKETLENS_PASSWORD // empty')"
if [ -n "$PW" ] && [ "$PW" != "CHANGE-ME" ]; then
  HASH="$(docker run --rm caddy:2 caddy hash-password --plaintext "$PW")"
  JSON="$(printf '%s' "$JSON" | jq --arg h "$HASH" 'del(.MARKETLENS_PASSWORD) | .MARKETLENS_PASSWORD_HASH = $h')"
fi
printf '%s' "$JSON" | jq -r 'to_entries[] | "\(.key)=\(.value)"' > /opt/marketlens/.env.new

# Refuse to start with the placeholders Terraform created: a wrong database password or login would only fail later.
if grep -q '=CHANGE-ME$' /opt/marketlens/.env.new; then
  rm -f /opt/marketlens/.env.new
  echo "ERROR: the secret $SECRET_ID still has CHANGE-ME values. Set MARKETLENS_DB_PASSWORD (a long random text) and MARKETLENS_PASSWORD (the password you will sign in with) in AWS Secrets Manager, then run the deploy again." >&2
  exit 1
fi
# A "$" inside a value would be expanded by compose; the bcrypt hash contains them.
sed -i 's/\$/$$/g' /opt/marketlens/.env.new
mv /opt/marketlens/.env.new /opt/marketlens/.env
echo "Wrote /opt/marketlens/.env"
