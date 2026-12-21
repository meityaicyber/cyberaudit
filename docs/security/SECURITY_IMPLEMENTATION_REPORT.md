# CyberAudit Module-Wise Security Implementation Report

**Framework Mapping:** NIST SP 800-218 SSDF v1.1 (`PO`, `PS`, `PW`, `RV`) + OWASP ASVS v4.0  
**Branch:** `ssdlc-security-hardening`

---

## Module 1: Infrastructure, Docker, Deployment & Secrets
- **Files Modified / Added:** `backend/docker-compose.yml`, `backend/docker-compose.dev.yml`, `backend/.env.example`, `backend/.env.dev.example`, `backend/frontend/Dockerfile`, `backend/backend/Dockerfile`, `backend/ai_pipeline/Dockerfile`, `backend/frontend/.dockerignore`, `backend/ai_pipeline/Dockerfile.dockerignore`, `backend/backend/alembic.ini`, `backend/backend/tests/test_infrastructure_security.py`.
- **Controls Implemented:**
  - Enforced fail-closed secret validation (`SECRET_KEY`, `FILE_ENCRYPTION_KEY`, `AI_PIPELINE_API_KEY`, `DB_PASSWORD`) via `APP_ENV` / `ENVIRONMENT` detection (`Settings.validate_runtime_security()`).
  - Separated development overrides (`docker-compose.dev.yml`, `.env.dev.example`) from production (`docker-compose.yml`) and removed mutable `./backend/app` bind mount from production.
  - Added `seaweedfs-init` (`alpine:3.20`) so clean volume installs work under non-root `user: "1000:1000"` SeaweedFS containers (`master`, `volume`, `filer`).
  - Migrated frontend container to non-root `nginxinc/nginx-unprivileged:1.29-alpine` (Alpine `3.23.4`, UID `101`, explicit `USER nginx`) listening on unprivileged ports `8080`/`8443` with `cap_drop: [ALL]` and zero `cap_add`.
  - Applied Debian `apt-get upgrade -y`, `apk upgrade --no-cache`, and Python packaging upgrades (`pip>=26.3.1`, `setuptools>=78.1.1`, `wheel>=0.46.2`, `jaraco.context>=6.1.0`), resolving all fixable OS and Python CVEs.
  - Excluded host `certs/`, `*.pem`, `*.key`, and `.env` from Git and all `.dockerignore` build contexts.

## Module 2: Node.js Services Dashboard (`backend/services/`)
- **Files Modified:** `backend/services/server.js`, `backend/services/package-lock.json`, `backend/services/test/server.test.js`.
- **Controls Implemented:**
  - Argv-only `execFile` invocation (zero shell concatenation), regex + service allowlist (`SERVICES_ALLOWED_CONTAINERS` / `DEFAULT_ALLOWED_CONTAINERS`).
  - Fail-closed token auth (`SERVICES_DASHBOARD_TOKEN` -> `503` if unconfigured; SHA-256 `crypto.timingSafeEqual`).
  - Strict CORS origin middleware (`createCorsMiddleware`) selecting matched canonical origins from the configured `Set` rather than echoing raw headers, sliding-window per-IP rate limiting (`429`), `512 KiB` log truncation, credential/DB URL redaction, and loopback-only binding guard (`ALLOW_REMOTE_DASHBOARD`).

## Module 3: Backend Authentication, Authorization & Core APIs (`backend/backend/app/`)
- **Files Modified:** `config.py`, `main.py`, `dependencies.py`, `utils/security.py`, `schemas/auth.py`, `services/auth_service.py`, `services/audit_service.py`, `routers/auth.py`, `routers/users.py`, `tests/test_security_controls.py`.
- **Controls Implemented:**
  - **Token Transport Decision (Option A):** Short-lived `access_token` in client memory (`Authorization: Bearer`) + long-lived `refresh_token` in `HttpOnly`, `Secure` (prod), `SameSite=Lax`, path-scoped (`/api/auth`) cookie `ca_refresh_token` paired with double-submit CSRF cookie/header (`ca_csrf_token` / `X-CSRF-Token`) on `/refresh` and `/logout`.
  - Fixed `RefreshRequest.refresh_token: Optional[str] = None` in `backend/backend/app/schemas/auth.py` so cookie-based `/api/auth/refresh` works with `{}` payloads from browser clients.
  - Strict JWT validation enforcing algorithm allowlist (`HS256`/`HS384`/`HS512`), `exp`, `sub`, `type`, `jti`, `sid`, `iss`, and `aud`; Argon2id hashing with transparent legacy bcrypt upgrade; refresh-token rotation with reuse-triggered session revocation; `/refresh` IP rate limiter; PII masking in `audit_service._sanitize_details`.

## Module 4: File Ingestion, Storage, Reports & Analytics
- **Files Modified:** `models/{user,agency}.py`, `schemas/user.py`, `services/{user_service,zip_service,report_service,analytics_service}.py`, `alembic/versions/g1h2i3j4k5l6_add_user_agency_id.py`, `dependencies.py`, `utils/{file_utils,encryption_utils,seaweedfs_utils}.py`, `routers/{reports,batches,report_images,pipeline,analytics,ml_analytics,agencies}.py`, `scripts/rotate_file_encryption_key.py`, `tests/{test_key_rotation,test_security_controls}.py`, `seed_comprehensive_data.py`.
- **Controls Implemented:**
  - Added `User.agency_id` schema & Alembic migration plus centralized IDOR helpers (`ensure_report_access`, `resolve_scoped_agency_and_owner`) across reports, images, pipeline, analytics, ML analytics, and agencies; fixed `Agency.name` / `.agency_name` attribute bug in `routers/agencies.py` & `models/agency.py`.
  - Eliminated raw SQL `text()` queries in `analytics_service.py` (`get_trend`, `get_top_cwe`, `get_top_cve`, `get_affected_assets`) using parameterized SQLAlchemy ORM expressions.
  - Chunked streaming upload caps (`read_upload_with_limit`), strict extension-to-MIME pairing, nested archive rejection, ClamAV fail-closed scanning, server-side SHA-256 authority, and controlled Fernet key rotation & rollback tooling (`scripts/rotate_file_encryption_key.py`).

## Module 5: AI Pipeline (`backend/ai_pipeline/`)
- **Files Modified:** `backend/ai_pipeline/main.py`, `backend/ai_pipeline/Dockerfile`, `backend/ai_pipeline/Dockerfile.dockerignore`, `backend/ai_pipeline/test_ai_pipeline_security.py`.
- **Controls Implemented:**
  - Production fail-closed `X-API-Key` auth (`verify_api_key`), strict `report_id` & `.pdf`/`.docx` validation, chunked upload size limit, bounded SSE queue, secret log redaction, pipeline timeout (`900s`) + SSE disconnect cancellation, generic client errors, and optional startup model manifest SHA-256 verification (`VERIFY_MODEL_MANIFEST`).

## Module 6: Document Standardization Service (`document-standardization/report_to_json/`)
- **Files Modified:** `backends.py`, `storage.py`, `vlm.py`, `download.py`, `security/ooxml.py`, `tests/test_security_hardening.py`.
- **Controls Implemented:**
  - Strict local IP SSRF blocking (link-local/metadata `169.254.169.254`, IPv4-mapped IPv6, `0.0.0.0`, multicast/reserved) + single-resolve DNS pinning + redirect blocking + `trust_env=False`.
  - Replaced `urllib.request.urlopen` with `httpx.get(..., follow_redirects=False)` in `download.py` while enforcing `https://huggingface.co/` URL prefix validation.
  - `SeaweedFSDeepStorage` filer URL check, `<untrusted_document_content>` prompt delimiter sanitization in `vlm.py`, and OOXML XXE/DTD + nested archive + symlink blocking.

## Module 7: Frontend & Client-Side Security (`backend/frontend/`)
- **Files Modified / Added:** `package.json`, `package-lock.json`, `Dockerfile`, `nginx.conf`, `src/api/{tokenStore.js,axios.js}`, `src/contexts/{AuthContext,BulkUploadContext}.jsx`, `src/utils/excelMapping.js`, `src/pages/{ReportsPage,UploadReportPage}.jsx`.
- **Controls Implemented:**
  - Removed all `access_token`, `refresh_token`, and `user` persistence from `localStorage`; migrated to in-memory `tokenStore` + single-flight `HttpOnly` cookie/CSRF refresh.
  - Replaced SheetJS `xlsx@0.18.5` with `write-excel-file` + `read-excel-file` with formula-injection neutralization and prototype-pollution guards (`npm audit` = 0 CVEs).

## Module 8: Testing, CI/CD, Monitoring & Governance
- **Files Added / Updated:** `.github/workflows/security.yml`, `docs/security/*`, `docs/security/ROLLBACK_AND_KEY_ROTATION_RUNBOOK.md`, raw outputs under `docs/security/reports/`.
- **Controls Implemented:** Automated PR/push/weekly CI workflow running unit tests, production build, Bandit, Semgrep, `pip-audit`, `npm audit`, full-history Gitleaks (`--log-opts="HEAD"`), Trivy FS, and CycloneDX SBOMs; executed live staging integration tests, OWASP ZAP baseline scans, and Trivy container image scans.
