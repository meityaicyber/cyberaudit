# CyberAudit Key Rotation, Database Migration & Rollback Runbook

**Applies to:** PostgreSQL (`cyber-audit-db`), SeaweedFS (`seaweedfs-filer`), Backend (`FILE_ENCRYPTION_KEY`, `SECRET_KEY`, `DB_PASSWORD`, `AI_PIPELINE_API_KEY`, `SERVICES_DASHBOARD_TOKEN`), Frontend TLS (`backend/frontend/certs/`).

## 1. Pre-Flight Checklist (Before Any Mutation)

1. Confirm maintenance window / stop active writes on backend if migrating live encryption keys.
2. Check current Alembic revision & DB table counts without printing any `.env` values:
   ```powershell
   docker exec -e PYTHONPATH=/app cyber-audit-backend alembic current
   docker exec cyber-audit-db psql -U postgres -d cyber_audit -c `
     "SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM agencies) AS agencies, (SELECT count(*) FROM reports) AS reports, (SELECT count(*) FROM file_storage) AS file_storage;"
   ```
3. Take full PostgreSQL custom-format dump (`pg_dump -Fc`) and SeaweedFS volume/filer tarball outside the Git repository (for example `~/cyberaudit-backups/<timestamp>/`):
   ```powershell
   docker exec cyber-audit-db pg_dump -U postgres -d cyber_audit -Fc -f /tmp/cyber_audit_pre_rotation.dump
   docker cp cyber-audit-db:/tmp/cyber_audit_pre_rotation.dump <BACKUP_DIR>/cyber_audit_pre_rotation.dump
   docker cp cyber-audit-seaweedfs-filer:/data <BACKUP_DIR>/seaweedfs_filer_data
   docker cp cyber-audit-seaweedfs-volume:/data <BACKUP_DIR>/seaweedfs_volume_data
   ```

## 2. Controlled `FILE_ENCRYPTION_KEY` Rotation Procedure

Generate a new Fernet key securely in memory / secrets manager (never commit or paste into shell args):
```bash
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

1. **Dry-run verify all existing objects** against the current `FILE_ENCRYPTION_KEY`:
   ```bash
   docker exec -e PYTHONPATH=/app -e OLD_FILE_ENCRYPTION_KEY="$OLD_KEY" cyber-audit-backend \
     python /app/scripts/rotate_file_encryption_key.py --dry-run
   ```
   Verify `failed == 0` and `verified == <total file_storage rows>`.
2. **Execute atomic backup + re-encryption + post-write verification**:
   ```bash
   docker exec -e PYTHONPATH=/app -e OLD_FILE_ENCRYPTION_KEY="$OLD_KEY" -e NEW_FILE_ENCRYPTION_KEY="$NEW_KEY" cyber-audit-backend \
     python /app/scripts/rotate_file_encryption_key.py --execute --new-key-id v2-$(date -u +%Y%m%d) --backup-dir /tmp/key_rotation_backup
   ```
   Copy `/tmp/key_rotation_backup` out of the container immediately to `<BACKUP_DIR>/key_rotation_backup`!
3. **Cut over environment configuration**:
   - Update `FILE_ENCRYPTION_KEY` (and `DB_PASSWORD`, `SECRET_KEY`, `AI_PIPELINE_API_KEY`, `SERVICES_DASHBOARD_TOKEN`) in the operator's untracked `.env` / secrets store.
   - Restart `postgres` (with `ALTER USER postgres WITH PASSWORD ...` if changing existing DB volume password), `backend`, `ai-pipeline`, and `frontend`.
4. **Post-cutover verification**:
   - Confirm `alembic current` == `g1h2i3j4k5l6 (head)`.
   - Confirm `/api/health` returns `200 OK`.
   - Download at least one historical report via `/api/reports/{id}/download` and verify HTTP `200` + matching SHA-256.

## 3. Rollback Procedure

### A. Rollback Encryption Key Rotation
If application verification fails after `--execute`:
1. Restore the previous `FILE_ENCRYPTION_KEY` in the runtime environment.
2. Run rollback using the saved `rollback_manifest.json`:
   ```bash
   docker exec -e PYTHONPATH=/app -e OLD_FILE_ENCRYPTION_KEY="$OLD_KEY" cyber-audit-backend \
     python /app/scripts/rotate_file_encryption_key.py --rollback /tmp/key_rotation_backup/rollback_manifest.json
   ```
3. Confirm `restored == total` and `failed == 0`.

### B. Full Database & SeaweedFS Restore
If PostgreSQL schema or SeaweedFS state needs full rollback:
```powershell
docker exec -e PYTHONPATH=/app cyber-audit-backend alembic downgrade b4c5d6e7f8a9  # only if reverting g1h2i3j4k5l6
docker cp <BACKUP_DIR>/cyber_audit_pre_rotation.dump cyber-audit-db:/tmp/restore.dump
docker exec cyber-audit-db pg_restore -U postgres -d cyber_audit --clean --if-exists /tmp/restore.dump
```
Restore SeaweedFS volumes from `<BACKUP_DIR>/seaweedfs_filer_data` and `<BACKUP_DIR>/seaweedfs_volume_data` while SeaweedFS containers are stopped.
