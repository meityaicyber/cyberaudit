# Asset Inventory

**Project:** CyberAudit (`cyberaudit` / `document-standardization`)

---

| Asset ID | Asset Name | Type | Classification | Location | Owner / Steward | Security Controls Required |
|---|---|---|---|---|---|---|
| **AST-01** | Audit Report Files (PDF/DOCX/TXT) | Unstructured Client Data | **Confidential / Restricted** | SeaweedFS (`YYYY/MM/<sha256>.pdf`), `raw_batches/` staging | Backend / Platform Ops | Malware scan pre-conversion, Fernet encryption at rest, RBAC + ownership checks, SHA-256 integrity. |
| **AST-02** | Extracted Report Images & Manifests | Derived Client Data | **Confidential** | SeaweedFS `images/<report_id>/`, `report_images` table, local `deep_storage/` | AI Pipeline / Backend | Validated `report_id`/SHA-256 paths, safe raster MIME types, RBAC access control. |
| **AST-03** | Structured Findings & Analytics DB | Structured Relational / JSONB Data | **Confidential** | PostgreSQL `cyber_audit` (`reports_data`, `detailed_observations`, `anomaly_*`, `clustering_*`, `trend_*`) | Backend / DBA | Strong `DB_PASSWORD`, localhost/private network binding, parameterized queries, agency/role scoping. |
| **AST-04** | User Accounts, Roles & Sessions | Identity & Access Data | **Confidential / PII** | PostgreSQL (`users`, `roles`, `user_roles`, `user_sessions`) | Backend Auth | Argon2id password hashes, unique `session_id` + hashed refresh tokens, strict RBAC. |
| **AST-05** | Audit Logs & Security Events | Forensic / Compliance Telemetry | **Internal / Sensitive** | PostgreSQL (`audit_logs`, `security_events`) | Security / Audit | Restricted to `ADMIN`/`AUDITOR`, PII/credential redaction, append-only intent. |
| **AST-06** | Cryptographic Secrets & Keys | Credentials / Keys | **Secret (Critical)** | `.env` (`SECRET_KEY`, `FILE_ENCRYPTION_KEY`, `DB_PASSWORD`, `AI_PIPELINE_API_KEY`, `SERVICES_DASHBOARD_TOKEN`) | Platform Ops / Release Owner | Never committed, runtime validation, rotation procedures, omitted from logs/images. |
| **AST-07** | TLS Certificates & Private Keys | PKI Key Material | **Secret (Critical)** | `backend/frontend/certs/` (mounted to Nginx `/etc/nginx/certs`) | Platform Ops | Excluded from Git/Docker build layers; mounted read-only; rotate legacy dev key. |
| **AST-08** | VLM & ML Model Weights | AI Artifacts | **Internal** | `document-standardization/models/`, `backend/models_cache/` | ML / AI Engineering | Read-only container mounts, SHA-256 verification via `models/manifest.json`, offline runtime (`HF_HUB_OFFLINE=1`). |
| **AST-09** | Container Runtime & Docker Socket | Infrastructure Control | **Critical** | Host Docker Engine accessed by `backend/services/server.js` | Platform Ops | `execFile` argv-only, strict container allowlist, token auth, localhost bind, rate limits. |
