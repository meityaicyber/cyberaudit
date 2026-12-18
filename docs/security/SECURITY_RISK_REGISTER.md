# Security Risk Register (Phase 1 Draft)

**Project:** CyberAudit (`cyberaudit` / `document-standardization`)

---

| Risk ID | Finding / Threat Ref | Module | Risk Description | Inherent Severity | Current Status | Planned Phase | Owner |
|---|---|---|---|---|---|---|---|
| **RSK-01** | F-01 / T-01 | Module 6 | SSRF via link-local/metadata IP (`169.254.169.254`) and DNS rebinding TOCTOU in `backends.py` | **High** | `OPEN` | Phase 2 & Phase 6 | Engineering |
| **RSK-02** | F-02 / T-02 | Module 4 | Missing object/agency authorization on report read/download, batch read/stream, and analytics/ML routes | **High** | `OPEN` | Phase 2 & Phase 5 | Engineering |
| **RSK-03** | F-03 / T-03 | Module 7 | Vulnerable `xlsx@0.18.5` dependency (Prototype Pollution & ReDoS) in frontend | **High** | `PARTIALLY_MITIGATED` | Phase 2 & Phase 7 | Engineering |
| **RSK-04** | F-04 / T-04 | Module 3 / 7 | `localStorage` token storage & optional `sid` in `get_current_user` | **High** | `OPEN` | Phase 4 & Phase 7 | Engineering |
| **RSK-05** | F-05 / T-05 | Module 1 | Legacy TLS key/cert in Git history + unpinned `:latest` images / container hardening gaps | **High** | `PARTIALLY_MITIGATED` | Phase 2 & Phase 3 | Ops / Release |
| **RSK-06** | F-06 / T-06 | Module 4 / 5 | Unbounded `await file.read()` before upload size enforcement (memory exhaustion DoS) | **Medium** | `OPEN` | Phase 5 & Phase 6 | Engineering |
| **RSK-07** | F-07 / T-04 | Module 3 | Missing legacy hash migration, missing `iss`/`aud` JWT verification, no `/refresh` rate limit | **Medium** | `OPEN` | Phase 4 | Engineering |
| **RSK-08** | F-08 / T-09 | Module 5 | AI pipeline missing execution timeout, SSE disconnect cancellation, manifest verification, and thread-safe logging | **Medium** | `OPEN` | Phase 6 | Engineering |
| **RSK-09** | F-09 / T-07 | Module 2 | Node dashboard missing rate limiting, CORS guard, and HTTP route tests | **Medium** | `PARTIALLY_MITIGATED` | Phase 3 / Phase 8 | Engineering |
| **RSK-10** | F-10 / T-08 | Module 3 / 4 | Nested ZIP rejection missing; PII (`email`/`full_name`) stored unredacted in audit logs | **Medium** | `OPEN` | Phase 4 & Phase 5 | Engineering |
| **RSK-11** | F-11 | Module 8 | Missing CI/CD security pipeline, SBOM, and raw scan outputs | **Medium** | `OPEN` | Phase 8 | Security / Ops |
| **RSK-12** | F-12 | Module 6 | Stale `document-standardization/models/manifest.json` vs `config.MODELS` | **Low** | `OPEN` | Phase 6 / Ops | ML Engineering |
