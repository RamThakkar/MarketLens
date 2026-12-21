#!/bin/bash
# First boot (Amazon Linux 2023), from Terraform user_data. Installs Docker, mounts the data volume, schedules the nightly backup.
# Terraform fills in the one backup_bucket placeholder below before the script runs. Log: /var/log/cloud-init-output.log
set -euxo pipefail

dnf install -y docker jq dnf-automatic cronie
systemctl enable --now docker crond

mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL "https://github.com/docker/compose/releases/download/v2.32.4/docker-compose-linux-x86_64" -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

# The data volume (Postgres + untouched archive copies) is a separate EBS disk, so replacing the server never touches the data.
DEV="/dev/sdf"
for i in $(seq 1 30); do
  REAL="$(readlink -f "$DEV" 2>/dev/null || true)"
  [ -b "$REAL" ] || REAL="$(lsblk -dpno NAME,SERIAL | awk '/vol/ {print $1; exit}')"
  [ -n "$REAL" ] && [ -b "$REAL" ] && break; sleep 2
done
if ! blkid "$REAL" >/dev/null 2>&1; then mkfs.xfs "$REAL"; fi
mkdir -p /data
grep -q " /data " /etc/fstab || echo "UUID=$(blkid -s UUID -o value "$REAL") /data xfs defaults,nofail 0 2" >> /etc/fstab
mount -a
mkdir -p /data/postgres /data/raw /opt/marketlens
chown 999:999 /data/postgres          # the postgres user inside the container
chown 1654:1654 /data/raw             # the "app" user inside the .NET image
chmod 700 /opt/marketlens

echo "${backup_bucket}" > /opt/marketlens/backup-bucket
echo "0 20 * * * root /opt/marketlens/backup.sh >> /var/log/marketlens-backup.log 2>&1" > /etc/cron.d/marketlens-backup   # 20:00 UTC = 01:30 IST

sed -i 's/^upgrade_type.*/upgrade_type = security/; s/^apply_updates.*/apply_updates = yes/' /etc/dnf/automatic.conf
systemctl enable --now dnf-automatic.timer
