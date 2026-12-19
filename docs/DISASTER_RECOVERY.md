# CampusRide Backup & Disaster Recovery Plan

## 1. Proposed Recovery Objectives (Target SLOs)

> **Status Note:** The RPO/RTO targets below are **proposed design objectives** for managed cloud deployment (RDS Multi-AZ + S3 + Redis AOF), not yet SLA-verified in a live production cluster. Local backup/restore drills have been executed against Docker PostgreSQL.

- **Proposed RPO (Recovery Point Objective):** `<= 5 minutes` (via RDS automated WAL point-in-time recovery + Redis AOF persistence).
- **Proposed RTO (Recovery Time Objective):** `<= 30 minutes` for full database + stateless API recovery on ECS Fargate.

---

## 2. Backup Strategies by Data Store

1. **PostgreSQL (`postgis/postgis:16-3.4` / Managed RDS):**
   - Automated daily snapshots (14-day retention in [main.tf](file:///d:/Desktop/CampusRideshare_improved/infra/terraform/main.tf)) with KMS/AES encryption at rest.
   - Ad-hoc logical custom dumps via [scripts/backup-db.sh](file:///d:/Desktop/CampusRideshare_improved/scripts/backup-db.sh) producing `.dump` + `.sha256` verification checksums.
2. **Redis (`redis:7-alpine` / ElastiCache):**
   - Append-only file (`--appendonly yes`) enabled in [docker-compose.yml](file:///d:/Desktop/CampusRideshare_improved/docker-compose.yml).
   - Because Redis holds only ephemeral rate-limit windows, 30-second WS tickets, and pub/sub notifications, loss of Redis triggers graceful fallback rather than permanent data loss.
3. **Private Verification Documents (`UPLOAD_STORAGE_DIR` / S3 Bucket):**
   - Private AES-256 encrypted bucket with public access blocked (`aws_s3_bucket_public_access_block`).
   - Lifecycle purge aligned to `DOCUMENT_RETENTION_DAYS` (14 days post-verification).

---

## 3. Reproducible Backup & Restore Drill Commands

### Create Encrypted / Checksummed Backup
```bash
DATABASE_URL="postgresql://campusride:campusride_secure_pass@127.0.0.1:5433/campusride_db" \
  ./scripts/backup-db.sh
```

### Restore & Verify into Target Database
```bash
TARGET_DATABASE_URL="postgresql://campusride:campusride_secure_pass@127.0.0.1:5433/campusride_restore_test" \
  ./scripts/restore-db.sh ./backups/campusride_YYYYMMDD_HHMMSSZ.dump
```

### Containerized Drill (No Host `pg_dump` Required)
```bash
docker exec campusride-postgres pg_dump -U campusride -Fc campusride_db > campusride.dump
docker exec -i campusride-postgres pg_restore -U campusride -d campusride_restore_test --clean --if-exists < campusride.dump
```
