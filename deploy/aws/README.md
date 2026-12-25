# Deploy to AWS

Terraform for one server running the same Docker Compose setup, behind HTTPS.

```mermaid
flowchart LR
  U[Users] --> C[CloudFront + WAF]
  C -->|private| L[Internal load balancer]
  L --> S[EC2: Docker Compose]
  S --> W[CloudWatch logs]
```

- **HTTPS** on CloudFront's own address, so no domain is needed
- **Nothing on the internet reaches the server or load balancer directly.** There is no SSH
- **Rate limits** per address: `/optimize` 100, `/valhalla/` 1,000, everything 6,000 in 5 minutes
- **A failed server is replaced automatically**, with alarms, 14-day logs and an optional budget warning

## Tested

Deployed to `eu-north-1` in December 2026, checked, then destroyed:

| Check | Result |
|---|---|
| `check_phase1.py` against the live address | All pass except the known rural reverse lookup |
| `check_phase3.py` against the live address | All pass |
| Web app over HTTPS | Directions work |
| Server ports 22, 80 and 8080 from the internet | Closed |
| Map tiles | Served from CloudFront's cache on the second request |
| Rate limit on `/optimize` | Blocks with `403`; it takes about a minute to start |
| Server terminated on purpose | Replaced, and answering again after 127 seconds |

Not tested: email alerts and the budget warning, running for days, and heavy traffic.
The "no healthy server" alarm can show `ALARM` for about 15 minutes after the first deploy, until
AWS starts publishing the health data.

## Before you use it

- **The API has no keys or login.** Anyone with the address can use it, within the rate limits
- **One server** means a few minutes' downtime when it is replaced, including on every update
- It costs money while it exists: roughly $110–150 a month (an estimate; check current prices)
- Logs include search terms and coordinates, which may be people's locations

## Deploy

You need Terraform, the AWS CLI signed in, and permission to create these resources. The default
region is `eu-north-1`. Some organisations block regions; set `region` to one you are allowed.

```bash
cd deploy/aws
terraform init
terraform apply -var 'alert_email=you@example.com'
```

Leave `alert_email` out for no emails. With it, confirm the message AWS sends you.

The `url` output is your address. The server needs some minutes after `apply` finishes to
download the map image and start. Then run the checks from the repo root:

```bash
python infra/check_phase1.py https://YOUR-ADDRESS
python infra/check_phase3.py https://YOUR-ADDRESS
```

## Get a shell on the server

```bash
aws ssm start-session --target INSTANCE_ID
```

This needs the Session Manager plugin. The boot log is `/var/log/cloud-init-output.log`.

## Update

Change the code and run `terraform apply` again. The server is replaced with a new one.

## Remove everything

```bash
terraform destroy
```

This deletes all of it, including the server, its disk and the logs, and cannot be undone.

## For heavier use

Run two or more servers across zones (`min_size` and `desired_capacity` in `app.tf`), keep
Terraform state in S3, use your own domain and certificate, and put your own backend with
authentication in front of the API.
