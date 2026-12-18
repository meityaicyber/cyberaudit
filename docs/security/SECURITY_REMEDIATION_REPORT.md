# Security Remediation & Credential Rotation Report

**Project:** CyberAudit (`cyberaudit` / `document-standardization`)  
**Branch:** `ssdlc-security-hardening`

---

## 1. Credential & Key Rotation Checklist (Human Action Required)

All secrets or private keys that were previously committed to Git history or shipped as insecure defaults are listed below **by name and location only** (never by value). Findings remain **OPEN** until the assigned owner confirms rotation.

| Item ID | Credential / Key Name | Previously Exposed Location(s) | Exposure Scope | Owner | Rotation Action Required | Status |
|---|---|---|---|---|---|---|
| **ROT-01** | `backend/frontend/certs/key.pem` & `cert.pem` | Tracked in Git history (`5c70289` and earlier; untracked in `68e6dec`) | Repository history + local working directory | Platform Ops / Release Owner | Generate fresh TLS private key & CA-signed cert (or new local dev cert); never reuse prior key material. | **OPEN** (Awaiting Owner Confirmation) |
| **ROT-02** | `SECRET_KEY` (JWT signing secret) | Default placeholder in `backend/.env.example` & `backend/docker-compose.yml` prior to `68e6dec` | Any environment deployed with default example value | Platform Ops | Generate new 256-bit key (`openssl rand -hex 32`) in production `.env`; invalidates prior JWTs. | **OPEN** (Awaiting Owner Confirmation) |
| **ROT-03** | `FILE_ENCRYPTION_KEY` (Fernet key) | Default placeholder in `backend/.env.example` & `backend/backend/app/config.py` prior to `68e6dec` | Any environment that encrypted files using placeholder key | Platform Ops / Backend Owner | Generate unique Fernet key; if existing encrypted files in SeaweedFS used the old key, run a one-time re-encryption migration before retiring the old key. | **OPEN** (Awaiting Owner Confirmation) |
| **ROT-04** | `DB_PASSWORD` (`postgres`) | Default fallback in `backend/.env.example` & `backend/docker-compose.yml` prior to `68e6dec` | Any PostgreSQL volume initialized with default fallback | DBA / Platform Ops | Rotate `postgres` password (`ALTER USER postgres WITH PASSWORD ...`) and update `.env`. | **OPEN** (Awaiting Owner Confirmation) |
| **ROT-05** | `DEFAULT_ADMIN_PASSWORD` (`admin`) | Hardcoded default in `backend/README.md` & `backend/backend/app/config.py` prior to `68e6dec` | Any DB seeded with default admin credentials | Security / Admin Owner | Rotate `admin` password via user management / DB and set `SEED_DEFAULT_ADMIN=false`. | **OPEN** (Awaiting Owner Confirmation) |

---

## 2. Git History Cleanup Recommendation

`backend/frontend/certs/key.pem` and `cert.pem` were untracked in commit `68e6dec`, so they no longer exist on the tip of `ssdlc-security-hardening`. However, they still exist in earlier commits (`5c70289` and earlier).

- **Recommendation:** Because rewriting Git history changes all commit hashes for every collaborator, history cleanup is **not** performed automatically. Once credentials/keys above are rotated, schedule an approved maintenance window to purge `backend/frontend/certs/key.pem` and `backend/frontend/certs/cert.pem` from history using `git-filter-repo` and force-push with team coordination.
- **Approval Status:** **Pending explicit written approval from repository owner.**

---

## 3. Remediation Progress Log (Updated per Phase)

- **Phase 2 (Critical Fixes):**
  - Closed cloud-metadata (`169.254.169.254`), link-local, unspecified (`0.0.0.0`), multicast, and reserved IP SSRF bypasses + DNS-rebinding TOCTOU in `document-standardization/report_to_json/backends.py`.
  - Created initial Credential Rotation Checklist & Git history cleanup guidance above.
  - Frontend `xlsx@0.18.5` migration to `exceljs` and Phase 2 verification pending execution below.
