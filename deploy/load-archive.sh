#!/bin/bash
# Run ON THE SERVER (through SSM Session Manager) after the first deploy. It rebuilds the whole database from the public
# sources, so nothing has to be copied from anywhere. It runs in the background and takes roughly 30 to 60 minutes
# (about 2,400 NSE files fetched politely, plus the minute archives). Safe to re-run: existing rows are never changed.
#   sudo /opt/marketlens/load-archive.sh          then:   tail -f /var/log/marketlens-load.log
set -uo pipefail
if [ "${1:-}" != "--foreground" ]; then
  nohup "$0" --foreground > /var/log/marketlens-load.log 2>&1 &
  echo "Started in the background. Follow it with: tail -f /var/log/marketlens-load.log"
  exit 0
fi

cd /opt/marketlens
C="docker compose exec -T api dotnet cli/MarketLens.Cli.dll"
NOW_MONTH="$(TZ=Asia/Kolkata date +%Y-%m)"
TODAY="$(TZ=Asia/Kolkata date +%Y-%m-%d)"
echo "== $(date -u) start. IST month $NOW_MONTH"

$C migrate
for I in NIFTY50 BANKNIFTY SENSEX; do
  echo "== minute archive $I"; $C sync-technovus "$I" 2017-04 "$NOW_MONTH"
done

echo "== NSE official daily closes (recent first, so the levels you use every day are official within minutes)"
$C fetch-nse 2025-12-01 "$TODAY"
$C fetch-nse 2017-04-03 2025-11-30
# Budget and Muhurat sessions on weekends: a range skips weekends, so these single dates are fetched explicitly.
for D in 2020-02-01 2024-01-20 2024-03-02 2024-05-18 2025-02-01 2026-02-01 2026-11-08; do $C fetch-nse "$D"; done

echo "== Sensex values you entered from BSE (cross-checked against the minute archive; refused if they disagree)"
$C add-daily SENSEX 2026-12-21 83613.89 83802.17 83109.14 83277.82
$C add-close SENSEX 2026-12-18 83654.40 "previous close from the BSE page, entered by hand"

echo "== morning job for today"
$C morning "$TODAY"
echo "== $(date -u) done"
