variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "domain_name" {
  type        = string
  default     = ""
  description = "Optional. Leave empty to use the server's IP address (Caddy then serves a self-signed certificate: the browser warns once). With a domain, point its DNS A record at elastic_ip and Caddy gets a real certificate."
}
variable "allowed_cidrs" {
  type        = list(string)
  default     = ["0.0.0.0/0"]
  description = "Who may reach ports 80 and 443. Use your own IP, for example [\"203.0.113.7/32\"], to hide the site from everyone else."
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
