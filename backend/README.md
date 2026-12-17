# Cybersecurity Audit Report Management System

A production-ready full-stack application for managing cybersecurity audit reports with role-based access control, secure file upload with validation, metadata extraction, and comprehensive audit logging.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, Vite, Material UI, React Hook Form |
| Backend | FastAPI, SQLAlchemy, Alembic, Pydantic |
| Database | PostgreSQL 16 |
| Auth | JWT + Argon2 password hashing |
| Containerization | Docker, Docker Compose |

## Quick Start

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/)

### 1. Clone and Configure

```bash
# Copy environment template and populate all required secrets
cp .env.example .env
```

Generate strong secrets for `.env` (never use placeholders in production):
- `DB_PASSWORD`: strong PostgreSQL password (`openssl rand -base64 24`)
- `SECRET_KEY`: 256-bit JWT signing secret (`openssl rand -hex 32`)
- `FILE_ENCRYPTION_KEY`: Fernet encryption key (`python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`)
- `AI_PIPELINE_API_KEY`: internal service-to-service API key (`openssl rand -hex 32`)
- `SERVICES_DASHBOARD_TOKEN`: optional token if running `backend/services/server.js`

For local HTTPS via Nginx, generate self-signed development certificates in `frontend/certs/` (`cert.pem` and `key.pem` are git-ignored; see [setup_cert.md](setup_cert.md)).

### 2. Start the Application

```bash
docker compose up --build
```

This will:
- Start PostgreSQL 16 with health checks
- Wait for the database to be ready
- Run Alembic migrations to create all tables
- Seed default roles (ADMIN, AUDITOR, REVIEWER) and admin user
- Start the FastAPI backend on port 8000
- Build and serve the React frontend via Nginx on port 3000

### 3. Access the Application

| Service | URL |
|---------|-----|
| Frontend | [http://localhost:3000](http://localhost:3000) |
| Backend API | [http://localhost:8000](http://localhost:8000) |
| API Docs (Swagger) | [http://localhost:8000/docs](http://localhost:8000/docs) |

### 4. Login

If bootstrapping a fresh database, set `SEED_DEFAULT_ADMIN=true` and a strong `DEFAULT_ADMIN_PASSWORD` in `.env` for the first run, then disable `SEED_DEFAULT_ADMIN=false` and rotate credentials immediately.

## Security & SSDLC Controls

### Required Environment Variables
| Variable | Purpose | Production Requirement |
|---|---|---|
| `ENVIRONMENT` | Runtime mode (`production` / `development`) | Set to `production` |
| `DEBUG` | Debug mode toggle | Must be `false` |
| `ENABLE_API_DOCS` | Expose Swagger/OpenAPI docs | `false` in production |
| `DB_PASSWORD` | PostgreSQL password | Strong random secret |
| `SECRET_KEY` | JWT HS256 signing key | >= 32 chars random hex |
| `FILE_ENCRYPTION_KEY` | Fernet key for stored report encryption | Unique Fernet key |
| `AI_PIPELINE_API_KEY` | Shared key between `backend` and `ai-pipeline` | >= 24 chars random hex |
| `CLAMAV_REQUIRED` | Fail closed when ClamAV is unreachable | `true` |
| `LOCAL_IMPORT_ALLOWED_DIRS` | Permitted server directories for local import | Explicit safe mount (e.g. `/home/aicloud`) |
| `CORS_ORIGINS` | Allowed browser origins | Explicit origin list |
| `SERVICES_DASHBOARD_TOKEN` | Auth token for Node `services/server.js` | Random hex token |

### Security Assumptions
- TLS termination in production must use valid CA-signed certificates mounted to `/etc/nginx/certs`.
- Internal services (`postgres`, `seaweedfs-*`, `clamav`, `ai-pipeline`, `vllm`, `adminer`) are bound to `127.0.0.1` and not exposed on external interfaces.
- `ai-pipeline` is an internal microservice authenticated via `X-API-Key` and restricted CORS.

### SSDLC Hardening Changelog (by Module)
- **Infrastructure & Nginx (`docker-compose.yml`, `nginx.conf`, Dockerfiles)**: Removed fallback secrets; bound internal ports to `127.0.0.1`; gated `adminer` behind `tools` profile; switched Python images to non-root `appuser`; added Nginx security headers (CSP, HSTS, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `server_tokens off`), strong TLS ciphers, and bounded upload size (`2048m`).
- **Node Service Dashboard (`services/server.js`, `views/*.ejs`)**: Eliminated OS command injection by replacing `exec` with `execFile` + strict container name regex and live allowlist; added fail-closed token auth (`SERVICES_DASHBOARD_TOKEN`), localhost binding, CSP nonces, log secret redaction, and sanitized error responses.
- **FastAPI Auth, Config & RBAC (`app/config.py`, `main.py`, `dependencies.py`, `auth_service.py`, `users.py`, `audit_service.py`)**: Enforced fail-closed startup secret checks in production; disabled `/docs` by default; tightened CORS; added login sliding-window rate limiting/lockout; added `sid`/`iat`/`jti`/`iss` JWT claims and session revocation checks; enforced Argon2id, password complexity, role validation, self-demotion guards, LIKE wildcard escaping, and audit detail redaction.
- **FastAPI Ingestion, Storage & Analytics (`reports.py`, `report_images.py`, `batches.py`, `pipeline.py`, `zip_service.py`, `report_service.py`, `batch_service.py`, `seaweedfs_utils.py`, `file_utils.py`, `analytics_service.py`)**: Restricted local folder/file imports to `LOCAL_IMPORT_ALLOWED_DIRS` without symlinks; enforced `ADMIN`/`AUDITOR` RBAC and owner checks on mutating batch/pipeline routes; moved ClamAV scan ahead of LibreOffice conversion; added ZIP bomb limits (entry count, streaming size, compression ratio, symlink check); sanitized filenames & image `Content-Disposition`/MIME types; parameterized SQL time-window filters.
- **AI Pipeline (`backend/ai_pipeline/main.py`)**: Added `X-API-Key` auth, restricted CORS, `report_id` regex validation, upload size/extension checks, and sanitized SSE error events.
- **Frontend (`backend/frontend/src/`)**: Added safe JSON parsing in `AuthContext`, production error masking in `GlobalErrorBoundary`, prototype-pollution key filtering and spreadsheet formula-injection sanitization in `UploadReportPage`.

## Features

### Authentication & Authorization
- JWT access tokens (30 min expiry) + refresh tokens (7 day expiry)
- Refresh token rotation for security
- Argon2 password hashing
- Role-based access control (ADMIN, AUDITOR, REVIEWER)

### File Upload & Processing
- Drag & drop file upload with progress bar
- Supported formats: PDF, DOCX, TXT
- File validation: extension check, MIME type verification
- SHA256 hash generation and duplicate detection
- Metadata extraction (title, author, page count, etc.)
- Files stored at `/storage/reports/YYYY/MM/`

### Dashboard
- Total reports and users count
- Reports by status breakdown
- Recent uploads table

### User Management (Admin)
- Create, edit, deactivate users
- Role assignment with multi-select

### Audit Logging
- Tracks all file uploads, deletions, and user actions
- Filterable by action type
- Timestamped with user attribution

## API Endpoints

### Authentication
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/login` | Login and get tokens |
| POST | `/api/auth/refresh` | Refresh access token |
| POST | `/api/auth/logout` | Logout and revoke session |
| GET | `/api/auth/me` | Get current user profile |

### Reports
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/reports/upload` | Upload a report file |
| GET | `/api/reports` | List reports with search |
| GET | `/api/reports/{id}` | Get report details |
| GET | `/api/reports/{id}/download` | Download report file |
| DELETE | `/api/reports/{id}` | Delete report (admin) |

### Users
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/users` | List users (admin) |
| POST | `/api/users` | Create user (admin) |
| PUT | `/api/users/{id}` | Update user (admin) |
| DELETE | `/api/users/{id}` | Deactivate user (admin) |

### Other
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/audit-logs` | List audit logs (admin) |
| GET | `/api/dashboard/stats` | Dashboard statistics |
| GET | `/api/health` | Health check |

## Project Structure

```
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI application
│   │   ├── config.py            # Configuration settings
│   │   ├── database.py          # SQLAlchemy setup
│   │   ├── dependencies.py      # Auth dependencies
│   │   ├── models/              # SQLAlchemy models
│   │   ├── schemas/             # Pydantic schemas
│   │   ├── routers/             # API route handlers
│   │   ├── services/            # Business logic
│   │   └── utils/               # Security & file utilities
│   ├── alembic/                 # Database migrations
│   ├── requirements.txt
│   ├── Dockerfile
│   └── entrypoint.sh
├── frontend/
│   ├── src/
│   │   ├── App.jsx
│   │   ├── api/axios.js         # API client with interceptors
│   │   ├── contexts/            # Auth context
│   │   ├── components/          # Layout, guards
│   │   └── pages/               # All application pages
│   ├── Dockerfile
│   └── nginx.conf
├── docker-compose.yml
├── .env.example
└── README.md
```

## Database Schema

10 tables: `users`, `roles`, `user_roles`, `user_sessions`, `reports`, `report_metadata`, `file_validation`, `file_storage`, `audit_logs`, `security_events`

## Stopping the Application

```bash
docker compose down

# To also remove data volumes:
docker compose down -v
```

## Development

### Backend only (outside Docker)

```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### Frontend only (outside Docker)

```bash
cd frontend
npm install
npm run dev
```

## License

MIT