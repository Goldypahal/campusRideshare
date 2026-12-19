# Deployment, Build & Infrastructure Guide

## 1. Local Development
```bash
npm install
npm run dev
```
*Note: Without `DATABASE_URL`, local dev uses `MemStorage` and in-memory Redis fallback. With `DATABASE_URL` and `REDIS_URL`, full PostgreSQL + PostGIS + Redis backing is used.*

## 2. Docker Compose Stack (Full Local Production-Like Stack)
```bash
export JWT_SECRET="replace_with_32plus_char_unique_secret"
# Optional host port overrides if local Postgres (5432) or port 8000 are occupied:
export POSTGRES_PORT=5433
export REDIS_PORT=6380
export ML_SERVICE_PORT=8001

docker compose up -d --build
docker compose ps
```

## 3. Database Migrations
```bash
DATABASE_URL="postgresql://campusride:campusride_secure_pass@127.0.0.1:5433/campusride_db" \
  npm run db:migrate
```

## 4. Production Build
```bash
npx tsc --noEmit
npm run build
npm start
```

## 5. ML Training & Evaluation
```bash
python -m ml_service.train_models
# Optional real telemetry CSV:
python -m ml_service.train_models --dataset path/to/ride_telemetry.csv
```

## 6. Cloud Provisioning (Terraform + Blue/Green)
- Provision AWS VPC, RDS Postgres, ElastiCache Redis, private S3 verification bucket, ALB Blue/Green target groups (`api_blue` / `api_green`), Secrets Manager, and ECS cluster using [infra/terraform/main.tf](file:///d:/Desktop/CampusRideshare_improved/infra/terraform/main.tf):
```bash
cd infra/terraform
terraform init
terraform plan -var="environment=staging"
```
- **Blue/Green / Canary Traffic Shifting:** Deploy new task definitions to the inactive ALB target group (`api_green`), verify `/readyz` returns HTTP `200` (`database: true`, `redis.connected: true`), shift 10% weight first, observe [infra/observability/alerts.yml](file:///d:/Desktop/CampusRideshare_improved/infra/observability/alerts.yml) (`HighHttpErrorRate`, `HighHttpLatencyP95`), then complete cutover or roll back ALB listener weights immediately.
