output "elastic_ip" {
  value       = aws_eip.server.public_ip
  description = "Create a DNS A record for the domain pointing here."
}
output "instance_id" { value = aws_instance.server.id }
output "backup_bucket" { value = aws_s3_bucket.backup.bucket }
output "secret_name" { value = aws_secretsmanager_secret.app.name }
