# Module Inventory & Workstream Mapping

**Repository:** `cyberaudit` / `document-standardization` (MeitY / CERT-In Cybersecurity Audit Report Management & Standardization Platform)  
**Branch:** `ssdlc-security-hardening`  
**Baseline Commit:** `68e6dec` (branched from `clustring` at `5c70289`)  
**Remote:** `meityaicyber` (`https://github.com/meityaicyber/cyberaudit.git`)

---

## 1. Workstream-to-Module Mapping

| Prompt Workstream | Actual Repository Path(s) | Technology Stack | Status / Notes |
|---|---|---|---|
| **Module 1: Infrastructure, Docker, Deployment & Secrets** | `backend/docker-compose.yml`, `backend/docker-compose.gpu.yml`, `backend/.env.example`, `document-standardization/.env.example`, `backend/backend/Dockerfile`, `backend/backend/entrypoint.sh`, `backend/ai_pipeline/Dockerfile`, `backend/frontend/Dockerfile`, `backend/frontend/nginx.conf`, `backend/frontend/certs/`, `.gitignore`, `.dockerignore`, `backend/.gitignore`, `backend/.dockerignore`, `backend/backend/.dockerignore`, `backend/ai_pipeline/Dockerfile.dockerignore`, `backend/frontend/.dockerignore`, `scripts/download_all_dependencies.py`, `scripts/download_all.bat` | Docker Compose, Dockerfiles, Nginx, PostgreSQL 16, SeaweedFS, ClamAV, Adminer, vLLM | Present. **Redis:** Not applicable — component not present in repository. |
| **Module 2: Node.js Services & Dashboard** | `backend/services/server.js`, `backend/services/package.json`, `backend/services/package-lock.json`, `backend/services/start.bat`, `backend/services/views/index.ejs`, `backend/services/views/logs.ejs`, `backend/services/test/server.test.js` | Node.js, Express 5.2.1, EJS 7.0.1 | Present. Hosts Docker container status/log viewer only (no user auth). |
| **Module 3: Backend Auth, Authz & Core APIs** | `backend/backend/app/main.py`, `config.py`, `database.py`, `dependencies.py`, `models/user.py`, `models/agency.py`, `models/audit.py`, `routers/auth.py`, `routers/users.py`, `routers/agencies.py`, `routers/audit_logs.py`, `schemas/auth.py`, `schemas/user.py`, `schemas/agency.py`, `schemas/audit.py`, `services/auth_service.py`, `services/user_service.py`, `services/agency_service.py`, `services/audit_service.py`, `utils/security.py`, `utils/encryption_utils.py` | FastAPI 0.115.0, SQLAlchemy 2.0.35, Alembic 1.13.3, PyJWT, passlib[argon2], cryptography | Present. All user auth, JWT, RBAC, and audit logging live in FastAPI (not Express). |
| **Module 4: File Ingestion, Storage, Reports & Analytics** | `backend/backend/app/models/report.py`, `models/batch.py`, `models/clustering.py`, `models/anomaly.py`, `models/trend_analysis.py`, `routers/reports.py`, `routers/report_images.py`, `routers/batches.py`, `routers/pipeline.py`, `routers/analytics.py`, `routers/ml_analytics.py`, `routers/clustering.py`, `routers/anomaly.py`, `routers/trend_analysis.py`, `services/report_service.py`, `services/batch_service.py`, `services/zip_service.py`, `services/analytics_service.py`, `services/clustering_service.py`, `services/anomaly_service.py`, `services/trend_analysis/*`, `utils/file_utils.py`, `utils/clamav_utils.py`, `utils/seaweedfs_utils.py`, `utils/pdf_converter.py`, `utils/simhash_utils.py`, `backend/backend/seed_comprehensive_data.py`, `backend/vapt_ml_pipeline/*` | FastAPI, PyPDF2, python-docx, python-magic, clamd, httpx, scikit-learn, torch, transformers, prophet, hdbscan, timesfm | Present. Includes standalone offline ML scripts under `backend/vapt_ml_pipeline/`. |
| **Module 5: AI Pipeline Microservice** | `backend/ai_pipeline/main.py`, `backend/ai_pipeline/requirements.txt`, `backend/ai_pipeline/Dockerfile`, `backend/ai_pipeline/test_ai_pipeline_security.py` | FastAPI 0.115.0, Uvicorn, httpx | Present. Wraps `report_to_json.process_report` with SSE log/result streaming. |
| **Module 6: Document Standardization Service** | `document-standardization/report_to_json/` (`__init__.py`, `__main__.py`, `api.py`, `pipeline.py`, `config.py`, `backends.py`, `convert.py`, `storage.py`, `images.py`, `vlm.py`, `transcribe.py`, `structurer.py`, `textparse.py`, `grounding.py`, `coverage.py`, `download.py`, `gui.py`, `schema/*`, `security/gate.py`, `security/filetype.py`, `security/ooxml.py`, `security/rules/*.yar`), `document-standardization/gui_app.py`, `document-standardization/models/manifest.json` | Python, PyMuPDF (`fitz`), pdfplumber, Pillow, jsonschema, yara-python, httpx, pywin32 | Present. Air-gapped VLM pipeline + Tkinter GUI + YARA/OOXML pre-gate. |
| **Module 7: Frontend & Client-Side Security** | `backend/frontend/index.html`, `package.json`, `package-lock.json`, `vite.config.js`, `src/App.jsx`, `src/main.jsx`, `src/api/axios.js`, `src/contexts/*` (`AuthContext.jsx`, `BulkUploadContext.jsx`, `ThemeModeContext.jsx`), `src/components/*` (`ProtectedRoute.jsx`, `RoleGuard.jsx`, `GlobalErrorBoundary.jsx`, `Layout.jsx`, `BatchHistoryPanel.jsx`, `BulkProgressWidget.jsx`, `anomaly/*`, `clustering/*`, `trend_forecasting/*`), `src/pages/*` (`LoginPage.jsx`, `DashboardPage.jsx`, `ReportsPage.jsx`, `ReportDetailPage.jsx`, `UploadReportPage.jsx`, `UserManagementPage.jsx`, `AgencyManagementPage.jsx`, `AuditLogsPage.jsx`, `AnalyticsDashboardPage.jsx`, `MLAnalyticsDashboardPage.jsx`, `TrendAnalysisDashboardPage.jsx`, `ProfilePage.jsx`) | React 18.3.1, Vite 5.4.0, MUI 6.1.0, Axios 1.7.7, xlsx 0.18.5, zod 4.6.5 | Present. |
| **Module 8: Testing, CI/CD, Monitoring & Security Docs** | `document-standardization/tests/*` (15 test files + `conftest.py`), `backend/backend/tests/*` (5 test files), `backend/services/test/server.test.js`, `backend/ai_pipeline/test_ai_pipeline_security.py`, `docs/security/` (being created in Phases 0–10) | pytest 9.1.1, node:test, unittest | **CI/CD Workflows (`.github/workflows/`):** [Security workflow](../../.github/workflows/security.yml) present. |

---

## 2. External & Internal Integrations Inventory

| Integration | Protocol / Transport | Purpose | Source Location |
|---|---|---|---|
| **PostgreSQL 16** | TCP `:5432` (`postgresql+asyncpg`) | Primary relational & JSONB store (users, sessions, roles, reports, observations, batches, audit logs, ML runs) | `backend/backend/app/database.py`, `alembic/` |
| **SeaweedFS Filer/Master/Volume** | HTTP `:8888` / `:9333` / `:8082` | Encrypted report PDFs, raw batch staging files, extracted report images & manifests | `backend/backend/app/utils/seaweedfs_utils.py`, `document-standardization/report_to_json/storage.py` |
| **ClamAV (`clamd`)** | TCP `:3310` (`instream`) | Malware scanning of uploaded reports | `backend/backend/app/utils/clamav_utils.py` |
| **Local vLLM Server** | HTTP `:8000` (OpenAI-compatible `/v1`) | Air-gapped VLM inference (Nemotron 3 Nano Omni) | `document-standardization/report_to_json/backends.py` |
| **Hugging Face Hub (Offline/Staging only)** | HTTPS (`huggingface.co`, `HF_HUB_OFFLINE=1` at runtime) | Pre-staging model weights & NLP/embedding models | `document-standardization/report_to_json/download.py`, `scripts/download_all_dependencies.py` |
| **Docker Daemon CLI** | Local `docker` binary via `child_process.execFile` | Container status & log viewing | `backend/services/server.js` |
| **Microsoft Word COM / LibreOffice** | Local COM (`pywin32`) / `soffice` subprocess | DOCX/TXT-to-PDF conversion | `backend/backend/app/utils/pdf_converter.py`, `document-standardization/report_to_json/convert.py` |

---

## 3. Direct Dependency Manifests

- **Backend Python (`backend/backend/requirements.txt`)**: `fastapi==0.115.0`, `uvicorn[standard]==0.30.6`, `sqlalchemy[asyncio]==2.0.35`, `asyncpg==0.30.0`, `alembic==1.13.3`, `pydantic==2.9.2`, `pydantic-settings==2.5.2`, `PyJWT[cryptography]==3.3.0`, `passlib[argon2]==1.7.4`, `python-multipart==0.0.12`, `python-magic==0.4.27`, `PyPDF2==3.0.1`, `python-docx==1.1.2`, `httpx==0.27.2`, `argon2-cffi==23.1.0`, `clamd==1.0.2`, `simhash==2.1.2`, `cryptography==43.0.1`, `msoffcrypto-tool>=6.0.0`, `email-validator==2.1.1`, `pandas>=2.0.0`, `joblib>=1.3.0`, `scikit-learn>=1.3.0`, `statsmodels>=0.14.0`, `transformers>=4.30.0`, `torch>=2.0.0`, `prophet>=1.1.4`, `hdbscan>=0.8.33`, `sentence-transformers>=2.2.0`, `timesfm>=3.0.0`, `chronos-forecasting>=2.0.0`.
- **AI Pipeline Python (`backend/ai_pipeline/requirements.txt`)**: `fastapi==0.115.0`, `uvicorn[standard]==0.30.6`, `python-multipart==0.0.12`, `httpx>=0.27.0`.
- **Document Standardization Python (`document-standardization/requirements.txt` & `requirements-dev.txt`)**: `pymupdf>=1.24.0`, `pdfplumber>=0.10.0`, `Pillow>=10.1.0`, `jsonschema>=4.21.0`, `yara-python>=4.3.0`, `python-dotenv>=1.0.0`, `httpx>=0.27.0`, `pywin32>=306; sys_platform == "win32"`, `pytest>=8.0`.
- **Frontend Node.js (`backend/frontend/package.json`)**: `react@^18.3.1`, `react-dom@^18.3.1`, `axios@^1.7.7`, `@mui/material@^6.1.0`, `@mui/x-data-grid@^7.0.0`, `@tanstack/react-query@^5.103.2`, `react-router-dom@^6.26.0`, `react-hook-form@^7.53.0`, `react-dropzone@^14.2.3`, `recharts@^2.15.4`, `xlsx@^0.18.5` (resolved `0.18.5`), `zod@^4.6.5`, `vite@^5.4.0`.
- **Services Dashboard Node.js (`backend/services/package.json`)**: `express@^5.2.1`, `ejs@^7.0.1` (resolved `7.0.1` in `package-lock.json`).

---

## 4. Test Suite Inventory

- **Document Standardization (`document-standardization/tests/`)**: `conftest.py`, `test_api.py`, `test_backends.py`, `test_coverage.py`, `test_download.py`, `test_grounding.py`, `test_gui.py`, `test_images_storage.py`, `test_long_reports.py`, `test_manual.py`, `test_pipeline.py`, `test_review_fixes.py`, `test_schema.py`, `test_security.py`, `test_security_hardening.py`, `test_structurer.py`, `test_textparse.py`.
- **FastAPI Backend (`backend/backend/tests/`)**: `test_anomaly.py`, `test_clustering.py`, `test_report_images.py`, `test_trend_forecasting.py`, `test_security_controls.py`.
- **AI Pipeline (`backend/ai_pipeline/`)**: `test_ai_pipeline_security.py`.
- **Node Services (`backend/services/test/`)**: `server.test.js`.
- **Frontend (`backend/frontend/`)**: No automated unit/component test runner configured yet.
