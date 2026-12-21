# CyberAudit Security Release-Readiness Checklist

Target Branch: `ssdlc-security-hardening`  
Release Gate Policy: Releases are **BLOCKED** if any unresolved code/container vulnerability (fixable Critical/High) or unexecuted production cutover credential/key rotation (`RR-01` / `ROT-02`..`ROT-05`) remains open.

## Engineering & Security Control Gates
- [x] **No hardcoded production secrets or exposed keys in branch history/working tree:** `git-filter-repo` purged legacy TLS private keys and sample credentials from `ssdlc-security-hardening` (`gitleaks git --log-opts="HEAD"` = **0 leaks**); `.gitignore` & `.dockerignore` exclude `.env`, `*.pem`, `*.key`.
- [x] **Auth & Session Hardening:** Argon2id password hashing + legacy bcrypt rehash, strict JWT (`alg`, `exp`, `iss`, `aud`, `jti`, `sid`), `HttpOnly`/`Secure` refresh cookie + CSRF double-submit (`RefreshRequest` fixed for `{}` cookie refresh), brute-force & refresh rate limiting.
- [x] **Authorization & IDOR Prevention:** Server-side RBAC (`require_roles`) plus report/agency/ownership scoping (`users.agency_id` + migration `g1h2i3j4k5l6`), `Agency.name` / `.agency_name` router bug fixed, raw SQL analytics refactored to parameterized SQLAlchemy ORM (Semgrep = **0 ERROR**).
- [x] **Input Validation, File Security & Key Rotation Tooling:** Chunked upload caps, strict extension/MIME check, zip-bomb/symlink/nested-archive rejection, ClamAV fail-closed (`Eicar-Test-Signature` verified blocked in staging), controlled SeaweedFS Fernet rotation & rollback utility (`scripts/rotate_file_encryption_key.py`) built and verified (`5/5` unit tests + `4/4` staging execute/rollback PASS).
- [x] **SSRF & AI Pipeline Hardening:** Private/metadata/IPv4-mapped IPv6 blocking, single-resolve DNS pinning, redirect blocking, `download.py` migrated to `httpx`, untrusted delimiter isolation, optional manifest checksum verification.
- [x] **Infrastructure Least Privilege:** Non-root app containers (`appuser` UID 999, `nginx` UID 101 via `nginxinc/nginx-unprivileged:1.29-alpine`, `seaweedfs-init` for clean UID 1000 volume permissions), pinned base images, `no-new-privileges:true`, `cap_drop: [ALL]`, `read_only: true` + `tmpfs`, resource limits, healthchecks (`8/8` healthy in clean staging install).
- [x] **Supply Chain, Static, Container & Dynamic Scans Executed:**
  - Container Unit Suites: `27/27` backend/infra PASS, `39/39` AI/R2J PASS, `12/12` Node services PASS, `4/4` frontend PASS, Vite production build PASS.
  - Staging Integration Suite: `19/19` live HTTPS/RBAC/IDOR/ClamAV/Key-Rotation/AI-Auth/SSRF checks PASS.
  - Browser E2E Verification: Staging HTTP login, dashboard, reports, users, agencies, logout PASS (`https://13443` self-signed TLS cert & HTTP-to-HTTPS cookie reload documented in `RR-04`).
  - Scanners: Bandit (**0 High/Crit**), Semgrep (**0 ERROR**), `pip-audit` (**0 vulns**), `npm audit` (**0 vulns**), Trivy FS (**0 Critical/High**), Trivy Frontend Image (**0 Critical/High**, down from 60), Trivy Backend/AI Images (**0 fixable OS/runtime Python CVEs**), OWASP ZAP (**0 Fail / 0 High / 0 Critical**).

## Mandatory Pre-Deploy Operator Actions (Required at Production Promotion)
- [ ] **Execute Production Credential Rotation (`ROT-02`..`ROT-05`) & Provision CA TLS Certs:** Populate strong unique `DB_PASSWORD`, `SECRET_KEY`, `FILE_ENCRYPTION_KEY`, `AI_PIPELINE_API_KEY`, `SERVICES_DASHBOARD_TOKEN`, rotate legacy `admin` passwords / set `SEED_DEFAULT_ADMIN=false`, and mount CA-signed TLS cert/key in `./frontend/certs/`. (Dev host `backend/.env` and `cyber-audit-db` backed up at `C:\Users\priya\cyberaudit-backups\pre-remediation-20261221\`, intentionally left untouched per operator decision.)
- [ ] **Execute Live SeaweedFS Encryption Key Rotation:** Follow [ROLLBACK_AND_KEY_ROTATION_RUNBOOK.md](file:///c:/Users/priya/OneDrive/Desktop/uichange/document-standardization/docs/security/ROLLBACK_AND_KEY_ROTATION_RUNBOOK.md) using `--allow-missing-objects` to rotate the 59 live `v1` SeaweedFS objects cleanly in maintenance window (121 `kms-key-ag-*` seed metadata rows lack object bytes).
- [ ] **Confirm Updated GitHub Actions CI Run:** Verify `.github/workflows/security.yml` passes all jobs on the rewritten `meityaicyber/ssdlc-security-hardening` branch.

**Current Release Readiness Determination:** **CONDITIONAL PASS** (Codebase, containers, tests, and scans verified cleanly; production promotion gated on operator `.env` / CA cert / live SeaweedFS key rotation cutover & final green CI run.)
