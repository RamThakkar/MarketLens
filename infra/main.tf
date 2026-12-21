# One small server for MarketLens, separate from Dekovino: Docker (Postgres + API + Caddy), an Elastic IP,
# a separate encrypted data disk with daily snapshots, a private backup bucket, and secrets in Secrets Manager.
# No SSH: you reach the machine through SSM Session Manager.
terraform {
  required_version = ">= 1.10"
  backend "s3" {} # bucket, key and region are given by the Deploy workflow (partial configuration)
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "marketlens" } }
}

data "aws_caller_identity" "me" {}
data "aws_ssm_parameter" "al2023" { name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64" }

locals {
  prefix = "marketlens"
}

data "aws_availability_zones" "available" { state = "available" }

# Its own small public network, so nothing depends on a default VPC existing in the account.
resource "aws_vpc" "this" {
  cidr_block           = "10.40.0.0/24"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = local.prefix }
}
resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = local.prefix }
}
resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.this.id
  cidr_block              = "10.40.0.0/25"
  availability_zone       = data.aws_availability_zones.available.names[0]
  map_public_ip_on_launch = true
  tags                    = { Name = "${local.prefix}-public" }
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }
  tags = { Name = "${local.prefix}-public" }
}
resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_kms_key" "this" {
  description         = "MarketLens backups, release files and secrets"
  enable_key_rotation = true
}

# ---- private bucket: nightly database dumps and release tarballs --------------------------------------------------
resource "aws_s3_bucket" "backup" {
  bucket = "${local.prefix}-${data.aws_caller_identity.me.account_id}-backup"
}
resource "aws_s3_bucket_public_access_block" "backup" {
  bucket                  = aws_s3_bucket.backup.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_versioning" "backup" {
  bucket = aws_s3_bucket.backup.id
  versioning_configuration { status = "Enabled" }
}
resource "aws_s3_bucket_server_side_encryption_configuration" "backup" {
  bucket = aws_s3_bucket.backup.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.this.arn
    }
  }
}
resource "aws_s3_bucket_lifecycle_configuration" "backup" {
  bucket = aws_s3_bucket.backup.id
  rule {
    id     = "expire-old-dumps"
    status = "Enabled"
    filter { prefix = "postgres/" }
    expiration { days = var.backup_retention_days }
    noncurrent_version_expiration { noncurrent_days = 7 }
  }
  rule {
    id     = "expire-releases"
    status = "Enabled"
    filter { prefix = "releases/" }
    expiration { days = 30 }
  }
}

# ---- secrets: created with placeholders; you set the real values yourself (infra/README.md) -------------------------
resource "aws_secretsmanager_secret" "app" {
  name       = "${local.prefix}/app"
  kms_key_id = aws_kms_key.this.arn
}
resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    MARKETLENS_DB_PASSWORD       = "CHANGE-ME"
    MARKETLENS_DOMAIN            = var.domain_name != "" ? var.domain_name : aws_eip.server.public_ip
    MARKETLENS_USER              = "ram"
    MARKETLENS_PASSWORD          = "CHANGE-ME"
    MARKETLENS_ANGEL_API_KEY     = ""
    MARKETLENS_ANGEL_CLIENT_CODE = ""
    MARKETLENS_ANGEL_PIN         = ""
    MARKETLENS_ANGEL_TOTP_SECRET = ""
  })
  lifecycle { ignore_changes = [secret_string] } # Terraform never overwrites the values you set
}

# ---- identity of the server --------------------------------------------------------------------------------------
data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}
resource "aws_iam_role" "server" {
  name               = "${local.prefix}-server"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}
resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.server.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}
data "aws_iam_policy_document" "server" {
  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.app.arn]
  }
  statement {
    actions   = ["s3:PutObject", "s3:GetObject", "s3:ListBucket"]
    resources = [aws_s3_bucket.backup.arn, "${aws_s3_bucket.backup.arn}/*"]
  }
  statement {
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [aws_kms_key.this.arn]
  }
}
resource "aws_iam_role_policy" "server" {
  role   = aws_iam_role.server.id
  policy = data.aws_iam_policy_document.server.json
}
resource "aws_iam_instance_profile" "server" {
  name = "${local.prefix}-server"
  role = aws_iam_role.server.name
}

# ---- network: only 80 and 443 in. Postgres and the API have no ports on the host. -------------------------------------
resource "aws_security_group" "server" {
  name        = "${local.prefix}-server"
  description = "MarketLens: HTTP/HTTPS only"
  vpc_id      = aws_vpc.this.id

  ingress {
    description = "HTTP (redirects to HTTPS, and the certificate challenge)"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = var.allowed_cidrs
  }
  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = var.allowed_cidrs
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# ---- the server and its data disk -----------------------------------------------------------------------------------
resource "aws_instance" "server" {
  ami                    = data.aws_ssm_parameter.al2023.value
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.server.id]
  iam_instance_profile   = aws_iam_instance_profile.server.name
  user_data              = templatefile("${path.module}/../deploy/cloud-init.sh", { backup_bucket = aws_s3_bucket.backup.bucket })

  metadata_options {
    http_tokens                 = "required" # IMDSv2 only
    http_put_response_hop_limit = 2          # containers reach the instance role through Docker's bridge
  }
  root_block_device {
    volume_size = 20
    volume_type = "gp3"
    encrypted   = true
  }
  tags = { Name = "${local.prefix}-server" }
  lifecycle { ignore_changes = [ami, user_data] } # a newer AMI must not replace the machine; data is on its own disk anyway
}

resource "aws_ebs_volume" "data" {
  availability_zone = aws_instance.server.availability_zone
  size              = var.data_volume_gb
  type              = "gp3"
  encrypted         = true
  tags              = { Name = "${local.prefix}-data", Snapshot = "daily" }
  lifecycle { prevent_destroy = true }
}
resource "aws_volume_attachment" "data" {
  device_name = "/dev/sdf"
  volume_id   = aws_ebs_volume.data.id
  instance_id = aws_instance.server.id
}

resource "aws_eip" "server" {
  instance = aws_instance.server.id
  domain   = "vpc"
}

# ---- daily snapshots of the data disk -------------------------------------------------------------------------------
data "aws_iam_policy_document" "dlm_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["dlm.amazonaws.com"]
    }
  }
}
resource "aws_iam_role" "dlm" {
  name               = "${local.prefix}-dlm"
  assume_role_policy = data.aws_iam_policy_document.dlm_assume.json
}
resource "aws_iam_role_policy_attachment" "dlm" {
  role       = aws_iam_role.dlm.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole"
}
resource "aws_dlm_lifecycle_policy" "daily" {
  description        = "MarketLens data disk daily"
  execution_role_arn = aws_iam_role.dlm.arn
  state              = "ENABLED"
  policy_details {
    resource_types = ["VOLUME"]
    target_tags    = { Snapshot = "daily" }
    schedule {
      name = "daily"
      create_rule {
        interval      = 24
        interval_unit = "HOURS"
        times         = ["20:00"] # UTC, 01:30 IST
      }
      retain_rule { count = var.snapshot_retention }
      copy_tags = true
    }
  }
}
