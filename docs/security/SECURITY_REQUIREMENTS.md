# Security Requirements Specification

**Project:** CyberAudit (`cyberaudit` / `document-standardization`)  
**Standards:** NIST SP 800-218 (SSDF v1.1), OWASP ASVS v4.0

---

## 1. Cross-Cutting Security Requirements

### 1.1 Authentication & Session Management (ASVS V2 / V3)
- **REQ-AUTH-01:** All sensitive endpoints across FastAPI (`backend/backend`), AI Pipeline (`backend/ai_pipeline`), and Node Dashboard (`backend/services`) must enforce authentication; fail closed if auth configuration is missing in production.
- **REQ-AUTH-02:** Password hashing must use **Argon2id**. If a user presents a legacy hash format (e.g., bcrypt `$2a$`/`$2b$`/`$2y$`), `verify_password` must verify it and transparently re-hash to Argon2id on successful login without forcing a mass password reset.
- **REQ-AUTH-03:** JWT verification must enforce an explicit algorithm allowlist (`HS256`/`HS384`/`HS512`, never `none`), `exp`, `iat`, `jti`, `iss`, `aud`, `sub`, `type`, and `sid` (session ID).
- **REQ-AUTH-04:** Refresh token rotation must invalidate the previous refresh token hash; reuse of an already-rotated token must revoke the entire session. Constant-time comparison (`hmac.compare_digest`) must be used.
- **REQ-AUTH-05:** Sessions must be invalidated immediately on logout, user deactivation, password change, or role modification (`UserSession` deletion + required `sid` verification in `get_current_user`).
- **REQ-AUTH-06:** Brute-force rate limiting must protect both `/api/auth/login` and `/api/auth/refresh`.
- **REQ-AUTH-07 (Token Transport Architecture Decision — Pending Approval in Phase 1):**
  - *Recommended Option A:* Store `refresh_token` in an `HttpOnly`, `Secure`, `SameSite=Lax` (or `Strict`) cookie scoped to `/api/auth`, paired with a short-lived `access_token` kept **in React memory only** (never `localStorage`), plus double-submit / custom-header CSRF protection on cookie-authenticated endpoints (`/api/auth/refresh`, `/api/auth/logout`).
  - *Alternative Option B:* Full `HttpOnly` cookie transport for both `access_token` and `refresh_token` with CSRF token header validation on all state-changing requests.
  - Both eliminate `localStorage` token theft via XSS. Option A preserves Bearer header compatibility for API/SSE clients (`fetch` SSE streams) while eliminating persistent `localStorage` exposure.

### 1.2 Authorization & Access Control (ASVS V4)
- **REQ-AUTHZ-01:** Enforce RBAC (`ADMIN`, `AUDITOR`, `REVIEWER`) on every route using backend dependencies (`require_roles`); never rely on frontend `RoleGuard`.
- **REQ-AUTHZ-02:** Enforce object-level ownership and agency/role scoping on reports, report images, pipeline triggers, batches, and analytics/ML queries. Deny access by default.
- **REQ-AUTHZ-03:** Prevent horizontal/vertical privilege escalation (block self-deactivation, self-ADMIN removal, and unprivileged access to admin/auditor routes).

### 1.3 Secrets & Configuration (ASVS V14 / V6)
- **REQ-SEC-01:** Zero hardcoded production secrets or default admin credentials. Separate development vs. production via explicit `APP_ENV` / `ENVIRONMENT`.
- **REQ-SEC-02:** Application startup must fail closed in `production` if `SECRET_KEY`, `FILE_ENCRYPTION_KEY`, `AI_PIPELINE_API_KEY`, or `DB_PASSWORD` are missing, placeholders, or weak.
- **REQ-SEC-03:** Never log passwords, JWTs, API keys, Fernet keys, or private certificates. Redact PII/credentials from audit logs and dashboard logs.
- **REQ-SEC-04:** Exclude `.env`, `.pem`, `.key` from Git and Docker build contexts; track all previously committed secrets in the credential rotation checklist.

### 1.4 API, Input Validation & Data Protection (ASVS V5 / V7 / V8 / V13)
- **REQ-API-01:** Restrict CORS to explicit trusted origins; disable Swagger/OpenAPI docs in production unless `ENABLE_API_DOCS=true`.
- **REQ-API-02:** Stream-enforce upload size limits (`MAX_FILE_SIZE_MB`) before buffering unbounded payloads into memory.
- **REQ-API-03:** Parameterize all SQL queries; escape LIKE/ILIKE wildcards; validate UUIDs and enums cleanly.
- **REQ-API-04:** Treat client-supplied hashes as advisory only; always compute and persist authoritative SHA-256 server-side.
- **REQ-API-05:** Return generic error payloads to clients without stack traces, OS error strings, or filesystem paths.

### 1.5 File Ingestion, SSRF & Infrastructure (ASVS V12 / V14)
- **REQ-FILE-01:** Validate extension, MIME type, and magic bytes; scan with ClamAV **before** LibreOffice/DOCX conversion (fail closed when `CLAMAV_REQUIRED=true`).
- **REQ-FILE-02:** Enforce ZIP/OOXML limits (entry count, streaming uncompressed bytes, compression ratio, symlink rejection, no nested ZIP archives).
- **REQ-FILE-03:** Resolve server-side paths against approved roots (`LOCAL_IMPORT_ALLOWED_DIRS`) rejecting symlinks and traversal.
- **REQ-SSRF-01:** Allow only `http`/`https` schemes without URL credentials; reject `169.254.0.0/16` (cloud metadata), unspecified (`0.0.0.0`), multicast, and reserved IPs; resolve DNS once and pin socket connection to guard against DNS rebinding; disable or re-validate HTTP redirects; disable unintended proxy inheritance.
- **REQ-INFRA-01:** Bind internal services to `127.0.0.1`/internal Docker network; run containers as non-root with `no-new-privileges`, `cap_drop: [ALL]`, resource limits, pinned image tags, health checks, and hardened Nginx TLS/security headers.
