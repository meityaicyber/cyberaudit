# CyberAudit Security Code Review Checklist

Use this mandatory checklist during every pull request review before merging into protected branches (`main`, `master`, `ssdlc-security-hardening`). Aligned with **NIST SP 800-218 SSDF v1.1 (PW.7 / PW.8)** and **OWASP ASVS v4.0**.

## 1. Authentication & Session Management
- [ ] Sensitive endpoints require `get_current_user` / `require_roles(...)` / `verify_api_key` / `createAuthMiddleware`.
- [ ] Passwords use Argon2id (`hash_password`); any legacy hash check upgrades transparently on login (`verify_password_with_rehash`).
- [ ] JWT decoding enforces explicit allowed algorithms (`HS256`/`HS384`/`HS512`, never `none`), `exp`, `jti`, `sid`, `iss`, and `aud`.
- [ ] Access tokens reside in memory only; refresh tokens reside in `HttpOnly`, `SameSite=Lax`, path-scoped cookies with CSRF double-submit verification.
- [ ] Session revocation triggers on logout, password change, role modification, account deactivation, and refresh-token reuse.

## 2. Authorization & IDOR Prevention
- [ ] Every report, batch, image, pipeline, analytics, and ML endpoint enforces server-side agency or ownership scoping (`ensure_report_access`, `resolve_scoped_agency_and_owner`).
- [ ] Administrative actions require `require_roles("ADMIN")` on the backend (UI guards are never relied upon for security).

## 3. Input Validation, Injection & File Handling
- [ ] Request bodies/params validated with Pydantic schemas and UUID path types.
- [ ] SQL uses ORM or parameterized `text(...)` bindings; `LIKE`/`ILIKE` wildcards escaped via `escape_like_pattern`.
- [ ] Uploads stream-read with size limits (`read_upload_with_limit`) BEFORE full memory buffering.
- [ ] File extensions and magic MIME bytes match strictly; ZIP archives enforce entry counts, compression ratio, expanded size, symlink rejection, zip-slip containment, and nested-archive blocking.
- [ ] Malware pre-gate (ClamAV + YARA/OOXML structural gate) runs before document conversion or AI parsing.
- [ ] Spreadsheet exports prefix formula trigger characters (`=`, `+`, `-`, `@`, `\t`, `\r`) with `'`.

## 4. Network, SSRF & AI Pipeline Safety
- [ ] Outbound HTTP fetches validate scheme (`http`/`https`), disallow embedded userinfo, block metadata/link-local/unspecified/multicast IPs, pin single DNS resolution against DNS rebinding, and disable unsafe redirects.
- [ ] Shell execution avoids `shell=True` / `exec` and uses argv arrays (`execFile`) with strict allowlists.
- [ ] LLM prompts delimit untrusted report content cleanly (`<untrusted_document_content>`) and strip closing tags.

## 5. Secrets, Logging & Infrastructure
- [ ] No real credentials, API keys, private keys, or certs in code or Docker build contexts (`.dockerignore` verified).
- [ ] Production startup fails closed when `SECRET_KEY`, `FILE_ENCRYPTION_KEY`, `AI_PIPELINE_API_KEY`, or `DB_PASSWORD` are weak/missing.
- [ ] Logs and audit details redact tokens/secrets and mask PII (`email`, `full_name`, `attempted_username`).
- [ ] Error responses omit stack traces and internal paths; containers run as non-root with `no-new-privileges:true`, dropped capabilities, and loopback-bound internal ports.
