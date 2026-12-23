import base64
import secrets
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings


_INSECURE_SECRET_PLACEHOLDERS = {
    "",
    "change-this-to-a-secure-256-bit-key-in-production",
    "local-dev-secret-key",
    "secret",
    "dev-only-insecure-secret-key-do-not-use-in-prod-0123456789abcdef",
}

_INSECURE_FERNET_PLACEHOLDERS = {
    "",
    base64.b64encode(b"12345678901234567890123456789012").decode(),
    "A" * 43 + "=",
}

_INSECURE_DB_PASSWORDS = {
    "postgres:postgres@",
    "supersecretpassword",
    "dev-only-postgres-password",
}


class Settings(BaseSettings):
    # Runtime mode
    APP_ENV: str = ""
    ENVIRONMENT: str = "development"
    DEBUG: bool = False
    ENABLE_API_DOCS: bool = False

    # Database
    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/cyber_audit"

    # JWT (must be set via env in production; ephemeral key generated only in non-prod if unset)
    SECRET_KEY: str = ""
    ALGORITHM: str = "HS256"
    JWT_ISSUER: str = "cyber-audit-backend"
    JWT_AUDIENCE: str = "cyber-audit-api"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # Cookie & CSRF transport (Option A: HttpOnly refresh cookie + in-memory access token)
    COOKIE_SECURE: bool = True
    REFRESH_COOKIE_NAME: str = "ca_refresh_token"
    CSRF_COOKIE_NAME: str = "ca_csrf_token"
    CSRF_HEADER_NAME: str = "X-CSRF-Token"

    # Auth brute-force protection
    AUTH_LOCKOUT_THRESHOLD: int = 5
    AUTH_LOCKOUT_WINDOW_MINUTES: int = 15
    AUTH_REFRESH_RATE_LIMIT: int = 30

    # File Storage
    STORAGE_PATH: str = "/storage/reports"
    ALLOWED_EXTENSIONS: List[str] = [".pdf", ".docx", ".txt"]
    MAX_FILE_SIZE_MB: int = 1000
    LOCAL_IMPORT_ALLOWED_DIRS: str = "/home/aicloud"
    MAX_ZIP_EXTRACTED_MB: int = 2048
    MAX_ZIP_ENTRIES: int = 500
    MAX_ZIP_COMPRESSION_RATIO: int = 100

    # SeaweedFS Storage
    SEAWEEDFS_FILER_URL: str = "http://localhost:8888"

    # File Encryption (Fernet key; required for encryption/decryption operations)
    FILE_ENCRYPTION_KEY: str = ""

    # ClamAV Integration
    CLAMAV_HOST: str = "clamav"
    CLAMAV_PORT: int = 3310
    CLAMAV_REQUIRED: bool = True

    # CORS & Host Security
    FRONTEND_URL: str = "http://localhost:3000"
    CORS_ORIGINS: str = ""
    TRUSTED_HOSTS: str = ""

    # AI Pipeline Service
    AI_PIPELINE_URL: str = "http://ai-pipeline:8001"
    AI_PIPELINE_API_KEY: str = ""

    # Admin bootstrap (disabled by default; enable explicitly for initial setup only)
    SEED_DEFAULT_ADMIN: bool = False
    DEFAULT_ADMIN_USERNAME: str = "admin"
    DEFAULT_ADMIN_PASSWORD: str = ""
    DEFAULT_ADMIN_EMAIL: str = "admin@cyberaudit.local"

    model_config = {
        "env_file": ".env",
        "case_sensitive": True,
    }

    def effective_environment(self) -> str:
        raw = (self.APP_ENV or self.ENVIRONMENT or "development").strip().lower()
        return raw

    def get_jwt_secret(self) -> str:
        if self.SECRET_KEY and self.SECRET_KEY not in _INSECURE_SECRET_PLACEHOLDERS:
            return self.SECRET_KEY
        if self.effective_environment() == "production":
            raise RuntimeError("SECRET_KEY must be set to a strong secret in production.")
        # Ephemeral per-process fallback for local dev/tests only
        if not self.SECRET_KEY:
            self.SECRET_KEY = secrets.token_hex(32)
        return self.SECRET_KEY

    def get_cors_origins(self) -> List[str]:
        origins: List[str] = []
        if self.CORS_ORIGINS:
            origins.extend([o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()])
        if self.FRONTEND_URL and self.FRONTEND_URL.strip() not in origins:
            origins.append(self.FRONTEND_URL.strip())
        if self.effective_environment() != "production":
            for dev_origin in ("http://localhost:3000", "https://localhost:3443", "http://localhost:5173"):
                if dev_origin not in origins:
                    origins.append(dev_origin)
        return origins

    def get_trusted_hosts(self) -> List[str]:
        if not self.TRUSTED_HOSTS:
            return []
        return [h.strip() for h in self.TRUSTED_HOSTS.split(",") if h.strip()]

    def get_allowed_local_dirs(self) -> List[Path]:
        if not self.LOCAL_IMPORT_ALLOWED_DIRS:
            return []
        dirs: List[Path] = []
        for raw in self.LOCAL_IMPORT_ALLOWED_DIRS.split(","):
            cleaned = raw.strip()
            if cleaned:
                dirs.append(Path(cleaned).resolve())
        return dirs

    def validate_runtime_security(self) -> None:
        """Fail closed in production if required security secrets are missing or weak."""
        env = self.effective_environment()
        if env != "production":
            return

        if not self.COOKIE_SECURE:
            raise RuntimeError("COOKIE_SECURE must be true in production.")

        if self.DEBUG:
            raise RuntimeError("DEBUG must be false in production.")

        if self.SECRET_KEY in _INSECURE_SECRET_PLACEHOLDERS or len(self.SECRET_KEY) < 32:
            raise RuntimeError("SECRET_KEY must be at least 32 characters and not a placeholder in production.")

        if self.FILE_ENCRYPTION_KEY in _INSECURE_FERNET_PLACEHOLDERS:
            raise RuntimeError("FILE_ENCRYPTION_KEY must be configured with a unique Fernet key in production.")

        if not self.AI_PIPELINE_API_KEY or self.AI_PIPELINE_API_KEY.startswith("dev-only-") or len(self.AI_PIPELINE_API_KEY) < 24:
            raise RuntimeError("AI_PIPELINE_API_KEY must be configured (>= 24 chars) in production.")

        if any(weak in self.DATABASE_URL for weak in _INSECURE_DB_PASSWORDS):
            raise RuntimeError("DATABASE_URL must not use default database credentials in production.")


settings = Settings()
