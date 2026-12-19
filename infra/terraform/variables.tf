variable "project" {
  type    = string
  default = "campusride"
}

variable "environment" {
  type    = string
  default = "staging"
}

variable "aws_region" {
  type    = string
  default = "ap-south-1"
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "availability_zones" {
  type    = list(string)
  default = ["ap-south-1a", "ap-south-1b"]
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "db_name" {
  type    = string
  default = "campusride_db"
}

variable "db_username" {
  type    = string
  default = "campusride"
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}
