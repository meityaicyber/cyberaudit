# Security Test Plan

**Project:** CyberAudit (`cyberaudit` / `document-standardization`)

---

## 1. Testing Strategy & Rules
- Every security control and vulnerability fix must have an automated negative/regression test written in the same phase as the fix.
- Test outcomes must be recorded strictly as **PASS**, **FAIL**, or **BLOCKED** (never report blocked/skipped tests as passed; record exact missing dependency/service).
- Raw scan outputs and test reports will be archived in `docs/security/reports/` during Phase 8–9.

## 2. Module Test Scope

| Module | Test File(s) | Required Security Scenarios |
|---|---|---|
| **Module 1 (Infra & Config)** | `backend/backend/tests/test_security_controls.py`, infra/compose config tests | Missing/weak prod secrets fail startup (`APP_ENV=production`); `APP_ENV=development` isolation; internal ports bound to `127.0.0.1`; non-root `USER` in Dockerfiles; `.env`/`.pem` excluded in `.dockerignore`; Nginx security headers & TLS ciphers present. |
| **Module 2 (Node Dashboard)** | `backend/services/test/server.test.js` | Unauthenticated (`401`/`503`), invalid token (`401`), valid token (`200`), command injection payloads (`400`), unknown container (`404`), rate limiting (`429`), error sanitization (`500`), secret redaction in logs. |
| **Module 3 (Backend Auth & RBAC)** | `backend/backend/tests/test_security_controls.py` | Invalid/expired/tampered/`alg=none`/wrong-`type`/missing-`sid`/wrong-`iss`/`aud` JWTs; refresh rotation & reuse revocation; login + refresh rate limits; inactive user rejection; legacy bcrypt hash verify + re-hash to Argon2id; RBAC (`REVIEWER` vs `AUDITOR` vs `ADMIN`); self-demotion block; PII/secret redaction in audit logs. |
| **Module 4 (Files, Storage & Analytics)** | `backend/backend/tests/test_security_controls.py` | Path traversal & symlink escape on local import; streaming oversized upload `413`; MIME/magic mismatch; malicious/nested ZIP & ZIP bombs; ClamAV malware block & fail-closed on scanner down; cross-user & cross-agency IDOR on downloads/batches/analytics; client hash mismatch ignored in favor of server SHA-256; SQLi/LIKE wildcard escaping. |
| **Module 5 (AI Pipeline)** | `backend/ai_pipeline/test_ai_pipeline_security.py` | Missing/invalid `X-API-Key` (`401`/`503`); malformed `report_id` (`400`); streaming oversized upload (`413`); unsupported file type (`400`); generic SSE error without stack traces; execution timeout & cancellation; prompt-injection resilience; model manifest checksum failure. |
| **Module 6 (Document Standardization)** | `document-standardization/tests/test_security.py`, `test_backends.py`, `test_security_hardening.py` | SSRF blocking localhost/private/link-local (`169.254.169.254`)/unspecified (`0.0.0.0`); HTTP redirect rejection; DNS rebinding pinned IP; `file://` scheme block; OOXML zip bomb/symlink/macro/remote-template block; PDF JS/embedded-exe block; storage traversal & SHA-256 validation. |
| **Module 7 (Frontend)** | `backend/frontend/src/**/*.test.*` (Vitest/unit) + `npm run build` | Corrupt `localStorage` handling; no `refresh_token`/`access_token` persisted in `localStorage`; Excel export formula sanitization & import size/key guards (with `exceljs`); PROD error boundary masking; XSS/unsafe HTML checks; Vite production build. |
| **Module 8 (SAST, SCA, Secret, Container, SBOM)** | `.github/workflows/security.yml` + `docs/security/reports/` | Bandit, Semgrep, `pip-audit`, `npm audit`, Gitleaks, Trivy, CycloneDX SBOM generation. |
