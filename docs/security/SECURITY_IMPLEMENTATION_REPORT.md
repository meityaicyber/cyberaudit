# CyberAudit Module-Wise Security Implementation Report

**Framework Mapping:** NIST SP 800-218 SSDF v1.1 (`PO`, `PS`, `PW`, `RV`) + OWASP ASVS v4.0  
**Branch:** `ssdlc-security-hardening`

---

## Module 1: Infrastructure, Docker, Deployment & Secrets
- **Files Modified / Added:** `backend/docker-compose.yml`, `backend/docker-compose.dev.yml`, `backend/.env.example`, `backend/.env.dev.example`, `backend/frontend/Dockerfile`, `backend/frontend/.dockerignore`, `backend/backend/alembic.ini`, `backend/backend/tests/test_infrastructure_security.py`.
- **Controls Implemented:**
  - Enforced fail-closed secret validation (`SECRET_KEY`, `FILE_ENCRYPTION_KEY`, `AI_PIPELINE_API_KEY`, `DB_PASSWORD`) via `APP_ENV` / `ENVIRONMENT` detection (`Settings.validate_runtime_security()`).
  - Separated development overrides (`docker-compose.dev.yml`, `.env.dev.example`) from production (`docker-compose.yml`) and removed mutable `./backend/app` bind mount from production.
  - Pinned `:latest` base images (`postgres:16.6`, `chrislusf/seaweedfs:3.79`, `vllm/vllm-openai:v0.6.6`, `adminer:4.8.1`, `clamav/clamav:1.4`, `nginx:1.27-alpine`).
  - Applied `no-new-privileges:true`, `cap_drop: [ALL]`, `read_only: true` + `tmpfs` (backend, ai-pipeline, frontend), CPU/memory limits, service healthchecks, and loopback `127.0.0.1` bindings for all internal ports.
  - Removed `COPY certs` from `backend/frontend/Dockerfile` and excluded `certs/`, `*.pem`, `*.key` in `backend/frontend/.dockerignore`.

## Module 2: Node.js Services Dashboard (`backend/services/`)
- **Files Modified:** `backend/services/server.js`, `backend/services/package-lock.json`, `backend/services/test/server.test.js`.
- **Controls Implemented:**
  - Argv-only `execFile` invocation (zero shell concatenation), regex + service allowlist (`SERVICES_ALLOWED_CONTAINERS` / `DEFAULT_ALLOWED_CONTAINERS`).
  - Fail-closed token auth (`SERVICES_DASHBOARD_TOKEN` -> `503` if unconfigured at startup/middleware; SHA-256 `crypto.timingSafeEqual`).
  - Strict CORS origin middleware (`createCorsMiddleware`), sliding-window per-IP rate limiting (`createRateLimiter` returning `429`), output truncation (`512 KiB`), credential/DB URL redaction (`redactSensitiveLogs`), and loopback-only binding guard (`ALLOW_REMOTE_DASHBOARD`).

## Module 3: Backend Authentication, Authorization & Core APIs (`backend/backend/app/`)
- **Files Modified:** `config.py`, `main.py`, `dependencies.py`, `utils/security.py`, `schemas/auth.py`, `services/auth_service.py`, `services/audit_service.py`, `routers/auth.py`, `routers/users.py`, `tests/test_security_controls.py`.
- **Controls Implemented:**
  - **Token Transport Decision (Option A):** Short-lived `access_token` in client memory (`Authorization: Bearer`) + long-lived `refresh_token` in `HttpOnly`, `Secure` (prod), `SameSite=Lax`, path-scoped (`/api/auth`) cookie `ca_refresh_token` paired with double-submit CSRF cookie/header (`ca_csrf_token` / `X-CSRF-Token`) on `/refresh` and `/logout`.
  - Strict JWT validation enforcing algorithm allowlist (`HS256`/`HS384`/`HS512`), `exp`, `sub`, `type`, `jti`, `sid`, `iss`, and `aud`.
  - Argon2id password hashing with transparent legacy bcrypt verification & auto-upgrade (`verify_password_with_rehash`).
  - Login & refresh sliding-window rate limiters, refresh-token rotation with reuse-triggered session revocation, session revocation on deactivation/role change/logout, and PII masking in audit logs (`audit_service._sanitize_details`).

## Module 4: File Ingestion, Storage, Reports & Analytics
- **Files Modified:** `models/user.py`, `schemas/user.py`, `services/user_service.py`, `alembic/versions/g1h2i3j4k5l6_add_user_agency_id.py`, `dependencies.py`, `utils/file_utils.py`, `services/zip_service.py`, `services/report_service.py`, `services/analytics_service.py`, `routers/{reports,batches,report_images,pipeline,analytics,ml_analytics,agencies}.py`.
- **Controls Implemented:**
  - Added `User.agency_id` schema & Alembic migration plus centralized IDOR helpers (`ensure_report_access`, `resolve_scoped_agency_and_owner`) across reports, report images, pipeline triggers, analytics, ML endpoints, and agency lookups.
  - Chunked streaming upload limits (`read_upload_with_limit`) preventing memory exhaustion before size checks.
  - Strict extension-to-MIME pairing (removed silent `.pdf`->`.txt` rewriting), nested archive rejection, `BadZipFile` error normalization, ClamAV fail-closed scanning, and server-side SHA-256 authority.

## Module 5: AI Pipeline (`backend/ai_pipeline/`)
- **Files Modified:** `backend/ai_pipeline/main.py`, `backend/ai_pipeline/test_ai_pipeline_security.py`.
- **Controls Implemented:**
  - `APP_ENV`-aware production fail-closed API key authentication (`verify_api_key`), strict `report_id` & `.pdf`/`.docx` validation, chunked upload size limit, bounded SSE queue, secret log redaction, pipeline timeout (`AI_PIPELINE_TIMEOUT_SECONDS`), SSE disconnect cancellation, generic error messages, and optional startup `manifest.json` SHA-256 integrity verification (`VERIFY_MODEL_MANIFEST`).

## Module 6: Document Standardization Service (`document-standardization/report_to_json/`)
- **Files Modified:** `backends.py`, `storage.py`, `vlm.py`, `security/ooxml.py`, `tests/test_security_hardening.py`.
- **Controls Implemented:**
  - SSRF hardening blocking link-local/cloud metadata (`169.254.169.254`), `0.0.0.0`, multicast, reserved, and IPv4-mapped IPv6 bypasses; single-resolve DNS pinning (`_pinned_dns_connection`); HTTP redirect blocking; `trust_env=False` proxy isolation.
  - `SeaweedFSDeepStorage` URL validation rejecting `file://`, metadata IPs, and embedded credentials.
  - Prompt injection defense delimiting report text inside `<untrusted_document_content>` with closing-tag neutralization (`sanitize_untrusted_transcript`).
  - OOXML `<!DOCTYPE`/`<!ENTITY` XXE detection, nested archive rejection, symlink rejection, and YARA malware pre-gate.

## Module 7: Frontend & Client-Side Security (`backend/frontend/`)
- **Files Modified / Added:** `package.json`, `package-lock.json`, `src/api/tokenStore.js`, `src/api/tokenStore.test.mjs`, `src/api/axios.js`, `src/contexts/AuthContext.jsx`, `src/contexts/BulkUploadContext.jsx`, `src/utils/excelMapping.js`, `src/utils/excelMapping.test.mjs`, `src/pages/UploadReportPage.jsx`, `src/pages/ReportsPage.jsx`.
- **Controls Implemented:**
  - Removed all `access_token`, `refresh_token`, and `user` persistence from `localStorage`; migrated to in-memory `tokenStore` + single-flight `HttpOnly` cookie/CSRF refresh.
  - Eliminated SheetJS `xlsx@0.18.5` vulnerability cleanly using `write-excel-file` + `read-excel-file` with formula-injection neutralization and `__proto__`/`constructor` key filtering (`npm audit` = 0 vulns).
  - Enforced client-side upload size checks while treating client validation strictly as UX.

## Module 8: Testing, CI/CD, Monitoring & Governance
- **Files Added:** `.github/workflows/security.yml`, `docs/security/SECURITY_REVIEW_CHECKLIST.md`, `docs/security/VULNERABILITY_RESPONSE_POLICY.md`, raw outputs & CycloneDX SBOMs under `docs/security/reports/`.
- **Controls Implemented:** Automated PR/weekly CI pipeline gating merges on pytest/Node tests, Vite production build, Bandit, Semgrep, `pip-audit`, `npm audit`, Gitleaks, Trivy, and CycloneDX SBOM generation.
