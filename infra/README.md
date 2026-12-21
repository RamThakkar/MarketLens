# MarketLens server (AWS)

One small server, separate from Dekovino. Everything runs on it in Docker: Postgres, the API (which also serves the page and runs the 08:45 IST job) and Caddy (HTTPS and a login). There is no RDS and no second machine.

**Status: written but never applied.** `terraform fmt` and shell syntax checks pass. `terraform validate`/`apply`, the Docker image build and the compose stack have not been run (no AWS access or Docker daemon where this was written). Expect to fix small things on the first run.

## What it creates
- EC2 `t3.small` (Amazon Linux 2023, IMDSv2 only), Elastic IP, security group with ports 80 and 443 only. No SSH: use SSM Session Manager.
- A separate encrypted 30 GB data disk for Postgres and the archive copies, with a daily snapshot (14 kept). Replacing the server never touches it.
- A private, versioned, KMS-encrypted S3 bucket for the nightly `pg_dump` (35 days) and release files.
- A Secrets Manager secret `marketlens/app`, created with placeholders. Terraform never overwrites the values.

## Deploy with GitHub Actions (same as Dekovino)
The **Deploy to AWS** workflow (`.github/workflows/deploy.yml`) does everything: tests, `terraform apply`, uploads the commit, has the server build and restart it through SSM, then checks the site. **CI** (`ci.yml`) runs the tests, including the Postgres ones, on every pull request.

One-time setup (needs your AWS and GitHub admin rights):
1. **AWS:** add this repository to the deploy role's trust policy, next to Dekovino's, so the role can be assumed from here:
   `"token.actions.githubusercontent.com:sub": ["repo:RamThakkar/Dekovino:environment:*", "repo:RamThakkar/MarketLens:environment:*"]`
   (use `StringLike` with a list). The role needs the same permissions as for Dekovino: EC2, IAM, S3, KMS, Secrets Manager, SSM and DLM.
2. **GitHub:** in the MarketLens repository, Settings, Environments, create `production` with the variable `AWS_DEPLOY_ROLE_ARN` (the same role ARN Dekovino uses) and optionally `AWS_REGION` (default `ap-south-1`). Optional secret `TFVARS` with extra settings, for example `allowed_cidrs = ["<your-ip>/32"]`.
3. Run **Deploy to AWS** (Actions, Run workflow). The first run creates everything and then **stops on purpose** at the secrets check.
4. In AWS Secrets Manager open `marketlens/app` and set the real values (never in chat or the repo):
   - `MARKETLENS_DB_PASSWORD`: a long random string.
   - `MARKETLENS_USER` / `MARKETLENS_PASSWORD`: your login. Type the password you will sign in with; the server turns it into the hash Caddy needs and never writes the plain text to its files. (An older secret with `MARKETLENS_PASSWORD_HASH` still works if you paste a bcrypt hash there.)
   - `MARKETLENS_ANGEL_*`: leave empty until you are ready; the page then shows archive values.
5. Run **Deploy to AWS** again, this time with **load_archive** ticked. It deploys, then rebuilds the database from the public sources in the background (30 to 60 minutes; follow `tail -f /var/log/marketlens-load.log` on the server through SSM).
6. Open `https://<elastic_ip>` (printed in the run summary). The certificate is self-signed on an IP, so the browser warns once; accept it, then sign in. With a domain later, set `domain_name` and point its A record at the IP.

Manual alternative: `terraform apply` in `infra`, then `deploy/deploy.sh <instance_id> <backup_bucket>`.

## Rules this setup keeps
- Postgres and the API publish no ports. Only Caddy is reachable, and only after the login.
- Angel One credentials exist only in Secrets Manager and in `/opt/marketlens/.env` (mode 600) on the server.
- The morning job runs inside the API at 08:45 IST on weekdays, retries until 09:10, and stores a snapshot. If data is not up to date it stores nothing and says why. It never invents a value.

## Not done yet
- Angel One has never been run for real. Confirm login, tokens and the daily close first (`angel-login`, `angel-quote`, `angel-compare-daily`).
- No CI pipeline; `deploy.sh` is run by hand.
- Check with Angel One whether API access needs a fixed IP (the Elastic IP gives you one).
