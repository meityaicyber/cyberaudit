# Secure Software Development Life Cycle (SSDLC) Policy

**Project:** CyberAudit (`cyberaudit` / `document-standardization`)  
**Standard Alignment:** NIST SP 800-218 (SSDF v1.1), OWASP ASVS v4.0, OWASP SAMM

---

## 1. Purpose & Scope
This policy defines mandatory security governance, engineering practices, roles, and release gates for all components of CyberAudit: infrastructure/Docker, Node.js services dashboard, FastAPI backend, AI pipeline microservice, `report_to_json` document standardization pipeline, React frontend, and ML/offline scripts.

## 2. NIST SSDF v1.1 Practice Alignment

| Practice Group | Objective | CyberAudit Implementation |
|---|---|---|
| **PO (Prepare the Organization)** | Define security requirements, roles, toolchains, and secure environments | Maintain `SECURITY_REQUIREMENTS.md`, `ASSET_INVENTORY.md`, `THREAT_MODEL.md`, pre-commit/CI security tooling, and separated dev/prod configurations (`APP_ENV`). |
| **PS (Protect the Software)** | Protect source code, secrets, artifacts, and releases from tampering/exposure | Enforce branch protection, prohibit committed `.env`/keys, require signed/pinned images & lockfiles, generate CycloneDX SBOMs, verify model checksums via `models/manifest.json`. |
| **PW (Produce Well-Secured Software)** | Design, implement, review, and verify secure code by default | Threat modeling before implementation, mandatory input/output/auth/SSRF/file controls, automated unit/negative security tests, SAST/SCA/secret/container scanning in CI. |
| **RV (Respond to Vulnerabilities)** | Identify, triage, remediate, and track vulnerabilities post-release | Maintain `VULNERABILITY_RESPONSE_POLICY.md`, `SECURITY_RISK_REGISTER.md`, credential rotation checklist, and SLA-driven patching. |

## 3. Roles & Responsibilities
- **Engineering / Developers:** Implement security controls alongside features, write regression/negative tests for every fix, resolve SAST/SCA findings before merge.
- **Security Reviewer / Tech Lead:** Review threat models, verify auth/authz/crypto/file changes using `SECURITY_REVIEW_CHECKLIST.md`, approve or reject release readiness.
- **Release / Operations Owner:** Provision production `.env` secrets and CA-issued TLS certificates, execute credential rotations, enforce `SECURITY_RELEASE_CHECKLIST.md`, monitor container/audit logs.

## 4. Mandatory 10-Step Change Lifecycle
Every significant feature, dependency update, or architectural modification must follow:
1. **Security Requirements:** Identify applicable auth, authz, data, API, and infra requirements.
2. **Threat Identification:** Update `THREAT_MODEL.md` (STRIDE) for new entry points or trust boundary crossings.
3. **Architecture & Design Review:** Verify fail-closed defaults, least privilege, and token/session boundaries.
4. **Secure Implementation:** Apply parameterized queries, strict path/URL validation, safe process APIs, and secret hygiene.
5. **Code Review:** Independent review against `SECURITY_REVIEW_CHECKLIST.md`.
6. **Automated Security Testing:** Add negative & regression tests covering fixed or newly introduced attack surfaces.
7. **Dependency & Configuration Scanning:** Run SAST (Bandit/Semgrep), SCA (`pip-audit`/`npm audit`), secret scan (Gitleaks), and container scan (Trivy).
8. **Remediation of Findings:** Resolve all Critical and High findings prior to release (or obtain documented, time-bound exception).
9. **Release Approval:** Complete `SECURITY_RELEASE_CHECKLIST.md`; never ship with unresolved Critical/High blockers.
10. **Post-Release Monitoring:** Review `audit_logs`, `security_events`, and dependency advisories under `VULNERABILITY_RESPONSE_POLICY.md`.

## 5. Severity Remediation SLAs & CI Release Gates
- **Critical:** Block merge and release immediately. Fix within 24 hours; emergency rotation if secrets exposed.
- **High:** Block release. Fix prior to production deployment (target <= 7 days).
- **Medium:** Remediate in current sprint / next scheduled release (<= 30 days) or document in `RESIDUAL_RISK_AND_EXCEPTION_REGISTER.md`.
- **Low / Informational:** Track in backlog; remediate opportunistically (<= 90 days).
- **No Silent Suppressions:** Findings may not be suppressed in CI without an entry in `RESIDUAL_RISK_AND_EXCEPTION_REGISTER.md` specifying owner, justification, compensating controls, and expiration date.
