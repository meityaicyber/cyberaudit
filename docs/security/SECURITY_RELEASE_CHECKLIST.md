# CyberAudit Security Release-Readiness Checklist

Target Branch: `ssdlc-security-hardening`  
Release Gate Policy: Releases are **BLOCKED** if any Critical/High code defect or unrotated production credential (`ROT-01`..`ROT-05`) remains open.

## Engineering & Security Control Gates
- [x] **No hardcoded production secrets or default admin credentials** in code (`backend/backend/app/config.py`, `backend/docker-compose.yml`, `alembic.ini`).
- [x] **Auth & Session Hardening:** Argon2id password hashing + legacy bcrypt rehash on login, strict JWT (`alg`, `exp`, `iss`, `aud`, `jti`, `sid`), `HttpOnly` refresh cookie + CSRF token protection, brute-force & refresh rate limiting.
- [x] **Authorization & IDOR Prevention:** Server-side role checks (`require_roles`) plus report/agency/ownership scoping (`users.agency_id` + migration `g1h2i3j4k5l6`).
- [x] **Input Validation & File Security:** Chunked streaming upload caps, strict extension/MIME matching, zip-bomb/symlink/nested-archive rejection, ClamAV & YARA/OOXML structural pre-gates, spreadsheet formula sanitization (`write-excel-file` + `read-excel-file`).
- [x] **SSRF & AI Pipeline Hardening:** Private/metadata/IPv4-mapped IPv6 blocking, single-resolve DNS pinning, redirect blocking, untrusted document delimiter isolation, startup model manifest checksum hook.
- [x] **Infrastructure Least Privilege:** Non-root app containers, pinned base images, `no-new-privileges:true`, `cap_drop: [ALL]`, `read_only: true` + `tmpfs`, resource limits, healthchecks, TLS/CSP Nginx config, secrets excluded from Git and Docker build contexts.
- [x] **Frontend Supply Chain & Production Build:** `npm audit` = **0 vulnerabilities** (Frontend & Services); Vite production build succeeds cleanly.
- [x] **SBOM & CI Security Gates:** CycloneDX SBOMs generated; `.github/workflows/security.yml` committed & pushed to `meityaicyber/ssdlc-security-hardening`.
- [x] **Container Unit Security Suites & Scans Executed:** `19/19` backend/infra tests, `39/39` AI/R2J tests, `16/16` Node/frontend tests, Vite production build, Bandit (`0 High / 0 Critical` across 19,197 LOC), `pip-audit` (`0` CVEs), and `npm audit` (`0` CVEs) all passed.

## Mandatory Pre-Deploy Operator Actions (Required Before Production Promotion)
- [ ] **Execute Rotation Checklist (`ROT-01`..`ROT-05`) + SeaweedFS Re-Encryption:** `cyber-audit-db` currently holds 15 users, 271 agencies, 180 reports, and 180 Fernet-encrypted `file_storage` records; `backend/.env` still holds placeholders and lacks `AI_PIPELINE_API_KEY`. Re-encrypt existing SeaweedFS files when rotating `FILE_ENCRYPTION_KEY`, rotate PostgreSQL password (`ALTER USER postgres ...`), replace dev TLS certs, and update `backend/.env`.
- [ ] **Rebuild Stack & Apply Alembic Migration (`g1h2i3j4k5l6`):** Run `docker compose -f backend/docker-compose.yml --env-file backend/.env up -d --build` (auto-applies `alembic upgrade head` from `b4c5d6e7f8a9` → `g1h2i3j4k5l6`) and assign `agency_id` to non-admin users.
- [ ] **Confirm GitHub Actions CI Run:** Verify `.github/workflows/security.yml` passes Semgrep, Gitleaks, and Trivy on `meityaicyber/ssdlc-security-hardening`.
- [ ] **Verify Container Runtime Health:** Run `docker compose up -d --build` in staging and confirm `postgres`, `seaweedfs-*`, `clamav`, `backend`, `ai-pipeline`, and `frontend` reach `healthy` status.
- [ ] *(Optional Post-Rotation)* Approve and execute `git-filter-repo` history purge for legacy `key.pem`/`cert.pem` commits (`<= 5c70289`).

**Current Release Readiness Determination:** **CONDITIONAL PASS (Staging / CI Verification Required; Pre-Deploy Credential Rotation Pending)**
