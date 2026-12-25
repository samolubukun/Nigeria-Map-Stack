terraform {
  required_version = ">= 1.6"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    archive = { source = "hashicorp/archive", version = "~> 2.0" }
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = var.name } }
}

# Web application firewalls for CloudFront can only be created in us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags { tags = { Project = var.name } }
}

variable "name" {
  description = "Prefix for resource names, and the Project tag."
  type        = string
  default     = "open-map"
}

variable "region" {
  type    = string
  default = "eu-north-1"
}

variable "instance_type" {
  description = "x86-64, at least 8 GB of memory."
  type        = string
  default     = "m7i-flex.large"
}

variable "alert_email" {
  description = "Where alarms and budget warnings go. Empty turns both notifications off."
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  type    = number
  default = 150
}

output "url" {
  value = "https://${aws_cloudfront_distribution.app.domain_name}"
}

output "autoscaling_group" {
  value = aws_autoscaling_group.app.name
}
