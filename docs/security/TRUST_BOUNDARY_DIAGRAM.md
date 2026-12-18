# Trust Boundary Diagram & Data Flows

**Project:** CyberAudit (`cyberaudit` / `document-standardization`)

---

## 1. Architecture & Trust Boundaries

```text
+-----------------------------------------------------------------------------------+
| ZONE 0: UNTRUSTED CLIENT                                                          |
|  Browser (User: ADMIN / AUDITOR / REVIEWER)                                       |
+-----------------------------------------------------------------------------------+
          |  TB-1: HTTPS (:3443) / HTTP (:3000) — Untrusted HTTP, Auth, Uploads
          v
+-----------------------------------------------------------------------------------+
| ZONE 1: DMZ / EDGE PROXY & SPA                                                    |
|  [Nginx + React 18 SPA] (backend/frontend)                                        |
|  - TLS termination, CSP, HSTS, X-Frame-Options, client_max_body_size              |
+-----------------------------------------------------------------------------------+
          |  TB-2: /api/* HTTP Proxy -> backend:8002 (JWT/Cookie + RBAC Boundary)
          v
+-----------------------------------------------------------------------------------+
| ZONE 2: CORE APPLICATION TIER                                                     |
|  [FastAPI Backend] (backend/backend)                                              |
|  - Auth, RBAC, Rate Limiting, Input Validation, Zip/Malware Orchestration         |
+-----------------------------------------------------------------------------------+
    |                     |                      |                     |
    | TB-3: SQL           | TB-4: TCP :3310      | TB-5: HTTP :8888    | TB-6: HTTP :8001
    | (asyncpg)           | (ClamAV instream)    | (SeaweedFS Filer)   | (X-API-Key + SSE)
    v                     v                      v                     v
+------------+      +-----------+         +--------------+      +-------------------+
| PostgreSQL |      |  ClamAV   |         |  SeaweedFS   |      | AI Pipeline       |
|  (:5432)   |      |  (:3310)  |         | (:8888/9333/ |      | (backend/         |
| [ZONE 3]   |      | [ZONE 3]  |         |  8082)       |      |  ai_pipeline)     |
+------------+      +-----------+         |  [ZONE 3]    |      | [ZONE 3]          |
      ^                                   +--------------+      +-------------------+
      | (tools profile, 127.0.0.1:8080)          ^                        |
+------------+                                   |                        | TB-7: In-Process
|  Adminer   |                                   +------------------------+   report_to_json
+------------+                                                            v
                                                                +-------------------+
                                                                | Document Pipeline |
                                                                | (YARA/OOXML/PDF)  |
                                                                +-------------------+
                                                                          |
                                                                          | TB-8: Air-Gapped
                                                                          | HTTP :8000 (Local IP)
                                                                          v
                                                                +-------------------+
                                                                | Local vLLM Server |
                                                                | (Nemotron 3 Nano) |
                                                                +-------------------+

+-----------------------------------------------------------------------------------+
| ZONE 4: INTERNAL OPS HOST                                                         |
|  Operator (127.0.0.1) --[TB-9: Token Auth]--> [Node Dashboard :8005] -> Docker CLI |
+-----------------------------------------------------------------------------------+
```

## 2. Trust Boundary Summary

| Boundary | Crossing Data | Primary Threats | Required Controls |
|---|---|---|---|
| **TB-1 (Browser -> Nginx)** | Credentials, JWT/cookies, uploaded PDFs/DOCX/ZIPs, rendered JSON/Excel | MITM, XSS, CSRF, large-body DoS, clickjacking | TLS 1.2/1.3, HSTS, CSP, `HttpOnly`/`SameSite` cookies, `client_max_body_size` |
| **TB-2 (Nginx -> FastAPI)** | API calls, bearer/cookie tokens, UUIDs, search filters, local paths | Auth bypass, IDOR, brute force, path traversal, SQLi | Argon2id, strict JWT+`sid`, RBAC + ownership/agency scoping, rate limit, `validate_local_path` |
| **TB-3 (FastAPI -> Postgres)** | Parameterized SQL, user/session/audit/report rows | SQL injection, credential leakage, data exposure | Bound parameters, LIKE escaping, strong `DB_PASSWORD`, localhost bind |
| **TB-4 (FastAPI -> ClamAV)** | Raw uploaded document bytes | Malware bypass, scanner unavailability (fail-open) | Pre-conversion scan, `CLAMAV_REQUIRED=true` fail-closed, semaphore limits |
| **TB-5 (Backend/Pipeline -> SeaweedFS)** | Encrypted PDFs, raw staged files, extracted PNGs/manifests | Path traversal, query smuggling, proxy hijacking, unauth access | `_validate_object_path`, `trust_env=False`, localhost/internal bind |
| **TB-6 (FastAPI -> AI Pipeline)** | `report_id`, decrypted PDF/DOCX bytes, SSE event stream | Unauthenticated invocation, OOM DoS, log/exception leaks | `X-API-Key` auth, streaming size cap, `report_id` regex, generic SSE errors, timeout |
| **TB-7 (`report_to_json` Parsers)** | Untrusted PDF/DOCX streams, embedded files, LibreOffice/Word | Zip bombs, PDF JS, VBA macros, remote templates, RCE | Fail-closed YARA gate, OOXML streaming/symlink limits, isolated LibreOffice profile |
| **TB-8 (`report_to_json` -> vLLM)** | Page images + extracted text prompts, JSON schema replies | SSRF (`file://`, metadata `169.254.169.254`, DNS rebinding, redirects), prompt injection | Scheme allowlist, block metadata/reserved IPs, single-resolve IP pinning, no redirects, prompt delimiters |
| **TB-9 (Ops -> Node Dashboard)** | Container names, log filter queries, container stdout/stderr | OS command injection, unauth log disclosure, secret leaks | `execFile` + regex/allowlist, fail-closed token auth, rate limit, log redaction |
