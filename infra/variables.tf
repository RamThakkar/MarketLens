variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "domain_name" {
  type        = string
  description = "The name you will open, for example marketlens.example.com. Point its DNS A record at the elastic_ip output."
}
variable "instance_type" {
  type    = string
  default = "t3.small"
}
variable "data_volume_gb" {
  type    = number
  default = 30
}
variable "backup_retention_days" {
  type    = number
  default = 35
}
variable "snapshot_retention" {
  type    = number
  default = 14
}
