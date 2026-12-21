# MarketLens server (AWS)

One small server, separate from Dekovino. Everything runs on it in Docker: Postgres, the API (which also serves the page and runs the 08:45 IST job) and Caddy (HTTPS and a login). There is no RDS and no second machine.

**Status: written but never applied.** `terraform fmt` and shell syntax checks pass. `terraform validate`/`apply`, the Docker image build and the compose stack have not been run (no AWS access or Docker daemon where this was written). Expect to fix small things on the first run.

## What it creates
- EC2 `t3.small` (Amazon Linux 2023, IMDSv2 only), Elastic IP, security group with ports 80 and 443 only. No SSH: use SSM Session Manager.
- A separate encrypted 30 GB data disk for Postgres and the archive copies, with a daily snapshot (14 kept). Replacing the server never touches it.
- A private, versioned, KMS-encrypted S3 bucket for the nightly `pg_dump` (35 days) and release files.
- A Secrets Manager secret `marketlens/app`, created with placeholders. Terraform never overwrites the values.

## First deploy
```bash
cd infra
cp terraform.tfvars.example terraform.tfvars      # set domain_name
terraform init && terraform apply
```
1. With no domain, the site is `https://<elastic_ip>`: Caddy serves a self-signed certificate, so the browser warns once (accept it). Traffic is still encrypted. Optionally set `allowed_cidrs` to your own IP so nobody else can even reach the login. With a domain, point its DNS A record at `elastic_ip` and set `domain_name`.
2. Set the real secret values (never in chat or the repo). In the AWS console open Secrets Manager, `marketlens/app`, and edit:
   - `MARKETLENS_DB_PASSWORD`: a long random string.
   - `MARKETLENS_USER` / `MARKETLENS_PASSWORD_HASH`: your login. Make the hash with
     `docker run --rm caddy:2 caddy hash-password` and paste the result.
   - `MARKETLENS_ANGEL_*`: leave empty until you are ready; the page then simply shows archive values.
3. From the repository root, with AWS credentials on your computer:
   `deploy/deploy.sh <instance_id> <backup_bucket>` (both are Terraform outputs). It uploads the code, and the server builds and starts it.
4. Load the archive once. On the server (SSM Session Manager) run `sudo /opt/marketlens/load-archive.sh`. It rebuilds the database from the public sources (Technovus minute archives and NSE official closes) in the background, about 30 to 60 minutes, then adds your two typed-in Sensex values and runs the morning job. Follow it with `tail -f /var/log/marketlens-load.log`. Nothing has to be copied from another machine.
5. Open the domain, sign in, check that the header says "Archive · to <yesterday>".

## Rules this setup keeps
- Postgres and the API publish no ports. Only Caddy is reachable, and only after the login.
- Angel One credentials exist only in Secrets Manager and in `/opt/marketlens/.env` (mode 600) on the server.
- The morning job runs inside the API at 08:45 IST on weekdays, retries until 09:10, and stores a snapshot. If data is not up to date it stores nothing and says why. It never invents a value.

## Not done yet
- Angel One has never been run for real. Confirm login, tokens and the daily close first (`angel-login`, `angel-quote`, `angel-compare-daily`).
- No CI pipeline; `deploy.sh` is run by hand.
- Check with Angel One whether API access needs a fixed IP (the Elastic IP gives you one).
