# Security Remediation & Credential Rotation Report

**Project:** CyberAudit (`cyberaudit` / `document-standardization`)  
**Branch:** `ssdlc-security-hardening`

---

## 1. Credential & Key Rotation Checklist (Human Action Required)

All secrets or private keys that were previously committed to Git history or shipped as insecure defaults are listed below **by name and location only** (never by value). Findings remain **OPEN** until the assigned owner confirms rotation.

| Item ID | Credential / Key Name | Previously Exposed Location(s) | Exposure Scope | Owner | Rotation Action Required | Status |
|---|---|---|---|---|---|---|
| **ROT-01** | `backend/frontend/certs/key.pem` & `cert.pem` | Tracked in Git history (`5c70289` and earlier; untracked in `68e6dec`); local dev copy remains ignored outside Git/Docker | Repository history + local working tree | Platform Ops / Release Owner | Generate fresh TLS private key & CA-signed cert for deployment; never reuse prior key material. | **OPEN** (Awaiting Owner Confirmation) |
| **ROT-02** | `SECRET_KEY` (JWT signing secret) | Default placeholder in `backend/.env.example` & `backend/docker-compose.yml` prior to `68e6dec` | Any environment deployed with default example value | Platform Ops | Generate new 256-bit key (`openssl rand -hex 32`) in production `.env`; invalidates prior JWTs. | **OPEN** (Awaiting Owner Confirmation) |
| **ROT-03** | `FILE_ENCRYPTION_KEY` (Fernet key) | Default placeholder in `backend/.env.example` & `backend/backend/app/config.py` prior to `68e6dec` | Any environment that encrypted files using placeholder key | Platform Ops / Backend Owner | Generate unique Fernet key; if existing encrypted files in SeaweedFS used the old key, run a one-time re-encryption migration before retiring the old key. | **OPEN** (Awaiting Owner Confirmation) |
| **ROT-04** | `DB_PASSWORD` (`postgres`) | Default fallback in `backend/.env.example` & `backend/docker-compose.yml` prior to `68e6dec`; placeholder in `alembic.ini` prior to Phase 8 | Any PostgreSQL volume initialized with default fallback | DBA / Platform Ops | Rotate `postgres` password (`ALTER USER postgres WITH PASSWORD ...`) and update `.env`. | **OPEN** (Awaiting Owner Confirmation) |
| **ROT-05** | `DEFAULT_ADMIN_PASSWORD` (`admin`) | Hardcoded default in `backend/README.md` & `backend/backend/app/config.py` prior to `68e6dec` | Any DB seeded with default admin credentials | Security / Admin Owner | Rotate `admin` password via user management / DB and set `SEED_DEFAULT_ADMIN=false`. | **OPEN** (Awaiting Owner Confirmation) |

---

## 2. Git History Cleanup Recommendation

`backend/frontend/certs/key.pem` and `cert.pem` were untracked in commit `68e6dec`, so they are absent from the HEAD tree of `ssdlc-security-hardening` and excluded by `.gitignore` and `.dockerignore`. However, blobs remain reachable in commits `5c70289` and earlier.

- **Recommendation:** Because rewriting Git history changes commit hashes across all clones, history cleanup is **not** performed automatically. After rotating `ROT-01`–`ROT-05`, schedule an approved maintenance window to purge `backend/frontend/certs/key.pem` and `backend/frontend/certs/cert.pem` from history using `git-filter-repo` and coordinate a clean re-clone / force-push.
- **Approval Status:** **Pending explicit written approval from repository owner.**

---

## 3. Remediation Summary by Implementation Phase

| Phase | Commit | Summary of Remediations | Verification Status |
|---|---|---|---|
| **Baseline / Initial** | `68e6dec` | Untracked certs, added `.dockerignore`/`.gitignore` protections, non-root Dockerfiles, Nginx TLS/CSP headers, parameterized SQL, SSRF/OOXML/YARA pre-gates, Argond2id & lockout foundations. | Verified baseline recorded in `BASELINE_SECURITY_AUDIT.md`. |
| **Phase 0–2** | `a127f75` | Produced SSDLC governance docs (`BASELINE_SECURITY_AUDIT.md`, `MODULE_INVENTORY.md`, `THREAT_MODEL.md`, `SECURITY_RISK_REGISTER.md`, etc.); fixed SSRF metadata/IPv4-mapped IPv6/DNS rebinding in `report_to_json/backends.py`; replaced vulnerable `xlsx@0.18.5` with `write-excel-file` + `read-excel-file` and formula-injection sanitization; upgraded `vite` & `react-router-dom`. | `npm audit` = 0 vulns; `node --test` & `pytest` R2J suite passed (`test_proxy_settings_are_ignored` deselected in sandbox). |
| **Phase 3 (Mod 1 & 2)** | `3fa04c3` | Added `APP_ENV`, pinned base image tags, dropped `ALL` caps, added `read_only` + resource limits + healthchecks in `docker-compose.yml`; created `docker-compose.dev.yml` & `.env.dev.example`; removed `COPY certs` from `frontend/Dockerfile` and excluded `certs/` in `frontend/.dockerignore`; hardened Node dashboard (`server.js`) with service allowlist, CORS middleware, IP rate limiter, log truncation, and loopback guard. | 12/12 Node dashboard tests PASS; 7/7 Infra static tests PASS. |
| **Phase 4 (Mod 3)** | `6888fcc` | Implemented Option A token transport (`HttpOnly` `SameSite=Lax` refresh cookie + CSRF double-submit header + short-lived in-memory access token); strict JWT `iss`/`aud`/`sid`/`jti` validation; transparent legacy bcrypt -> Argon2id re-hashing on login; `/refresh` IP rate limiter; PII masking (`email`, `full_name`, `attempted_username`) in `audit_service.py`. | Python compilation OK; container-only backend unit tests **SKIPPED/BLOCKED** on host without FastAPI/passlib/jose packages. |
| **Phase 5 (Mod 4)** | `ae5f0cf` | Added `users.agency_id` column + Alembic migration `g1h2i3j4k5l6`; enforced agency/ownership scoping across `reports`, `report_images`, `pipeline`, `agencies`, `analytics`, and `ml_analytics`; added chunked streaming upload cap (`read_upload_with_limit`); blocked nested archive bombs and corrupted ZIPs cleanly; removed silent extension rewriting. | Python compilation OK; container-only backend unit tests **SKIPPED/BLOCKED** on host. |
| **Phase 6 (Mod 5 & 6)** | `b7fc769` | Added chunked upload size cap, execution timeout, client SSE disconnect cancellation, secret log redaction, and optional startup model manifest SHA-256 verification to `ai_pipeline/main.py`; hardened `SeaweedFSDeepStorage` URL/SSRF validation, OOXML XXE/DTD + nested archive checks, and `<untrusted_document_content>` prompt delimiter sanitization in `vlm.py`. | 35/36 selected R2J tests PASS (1 skipped `fitz` unavailable, 1 deselected sandbox); `ai_pipeline` tests skipped on host without `fastapi`. |
| **Phase 7 (Mod 7)** | `5a7df94` | Migrated frontend auth (`tokenStore.js`, `axios.js`, `AuthContext.jsx`, `BulkUploadContext.jsx`, `ReportsPage.jsx`, `UploadReportPage.jsx`) to in-memory `access_token` + single-flight `HttpOnly` cookie/CSRF refresh; removed all tokens & user PII from `localStorage`; added client-side 1000MB upload guard. | 4/4 frontend unit tests PASS; Vite `6.4.6` production build PASS (`exit 0`). |
| **Phase 8–9** | `6b2c8f5` | Added `.github/workflows/security.yml` CI gates; replaced `alembic.ini` default DB URL placeholder; generated CycloneDX SBOMs (`sbom-frontend`, `sbom-services`, `sbom-python-requirements`); ran `npm audit` (0 vulns), local Python AST SAST (0 findings), secret scan, and Phase 9 checks. | Node (16/16), Vite build, `npm audit` PASS; container/pip-audit next phase. |
| **Phase 10+ (Docker Audit & CVE Remediation)** | Post-`421f488` | Executed full Linux container security tests (`backend-backend:latest` + `backend-ai-pipeline:latest`) and `bandit` / `pip-audit`: fixed `zip_service.py` Pass 2 indentation bug; replaced `python-jose`+`ecdsa` and `PyPDF2` with `PyJWT[crypto]>=2.15.1` & `pypdf>=7.4.1`; upgraded `fastapi>=0.168.3`, `uvicorn>=0.58.0`, `python-multipart>=0.0.36`, `cryptography>=51.0.1`, and `pip>=26.3.1` in Dockerfiles. | **19/19** backend/infra tests PASS; **39/39** AI/R2J tests PASS; **16/16** Node/frontend tests PASS; **Bandit** 0 High/Critical (19,197 LOC); **pip-audit** 0 vulns; **npm audit** 0 vulns. |
