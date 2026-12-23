import base64
import io
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest


class TestBackendSecurityControls(unittest.TestCase):
    """Negative and regression security tests for FastAPI backend controls."""

    def test_production_config_fails_closed_on_weak_secrets(self):
        pydantic_settings = pytest.importorskip("pydantic_settings")
        assert pydantic_settings is not None
        from app.config import Settings

        s = Settings(
            ENVIRONMENT="production",
            SECRET_KEY="change-this-to-a-secure-256-bit-key-in-production",
            FILE_ENCRYPTION_KEY=base64.b64encode(b"12345678901234567890123456789012").decode(),
            AI_PIPELINE_API_KEY="short",
            DATABASE_URL="postgresql+asyncpg://postgres:postgres@postgres:5432/cyber_audit",
        )
        with self.assertRaises(RuntimeError):
            s.validate_runtime_security()

    def test_fernet_rejects_placeholder_key(self):
        pytest.importorskip("cryptography")
        pytest.importorskip("pydantic_settings")
        from app.config import settings
        from app.utils.encryption_utils import get_fernet

        with patch.object(settings, "FILE_ENCRYPTION_KEY", base64.b64encode(b"12345678901234567890123456789012").decode()):
            with self.assertRaises(ValueError):
                get_fernet()

    def test_sanitize_filename_and_local_path_traversal(self):
        pytest.importorskip("magic")
        pytest.importorskip("pydantic_settings")
        from app.config import settings
        from app.utils.file_utils import sanitize_filename, validate_local_path

        self.assertEqual(sanitize_filename("../../evil\r\n.pdf"), "evil.pdf")
        self.assertNotIn("..", sanitize_filename("..\\..\\secret.docx"))

        with tempfile.TemporaryDirectory() as tmpdir:
            allowed_dir = Path(tmpdir) / "allowed"
            outside_dir = Path(tmpdir) / "outside"
            allowed_dir.mkdir()
            outside_dir.mkdir()
            secret_file = outside_dir / "secret.pdf"
            secret_file.write_bytes(b"%PDF-1.4")

            with patch.object(settings, "LOCAL_IMPORT_ALLOWED_DIRS", str(allowed_dir)):
                with self.assertRaises(ValueError):
                    validate_local_path(str(secret_file), must_be_dir=False)
                with self.assertRaises(ValueError):
                    validate_local_path(str(allowed_dir / ".." / "outside" / "secret.pdf"), must_be_dir=False)

    def test_seaweedfs_rejects_traversal_and_query_smuggling(self):
        pytest.importorskip("httpx")
        pytest.importorskip("pydantic_settings")
        from app.utils.seaweedfs_utils import _validate_object_path

        for bad in ("../etc/passwd", "images/../../secret", "foo?recursive=true", "bar#frag", "a\r\nb", ""):
            with self.assertRaises(ValueError):
                _validate_object_path(bad)

        self.assertEqual(_validate_object_path("2026/12/abcdef.pdf"), "2026/12/abcdef.pdf")

    def test_zip_service_blocks_zip_bomb_and_zip_slip(self):
        pytest.importorskip("docx")
        pytest.importorskip("magic")
        pytest.importorskip("pydantic_settings")
        from app.config import settings
        from app.services.zip_service import analyze_and_extract_zip

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("../../evil.pdf", b"%PDF-1.4 test")
            zf.writestr("normal/report.pdf", b"%PDF-1.4 " + b"A" * 4096)

        # Verify traversal entry is skipped while normal report passes
        reports, _, _ = analyze_and_extract_zip(buf.getvalue())
        self.assertEqual(len(reports), 1)
        self.assertEqual(reports[0].filename, "report.pdf")

        # Verify entry count limit blocks oversized archive
        with patch.object(settings, "MAX_ZIP_ENTRIES", 1):
            with self.assertRaises(ValueError):
                analyze_and_extract_zip(buf.getvalue())

    def test_password_complexity_and_role_validation(self):
        pytest.importorskip("pydantic")
        from pydantic import ValidationError
        from app.schemas.user import UserCreate

        with self.assertRaises(ValidationError):
            UserCreate(
                username="bad user!",
                email="not-an-email",
                password="weak",
                roles=["SUPERADMIN"],
            )

    def test_login_rate_limiter_blocks_brute_force(self):
        pytest.importorskip("sqlalchemy")
        pytest.importorskip("pydantic_settings")
        from app.services.auth_service import LoginRateLimiter, RefreshRateLimiter

        limiter = LoginRateLimiter()
        for _ in range(5):
            limiter.record_failure("admin", "10.0.0.5")
        self.assertTrue(limiter.is_blocked("admin", "10.0.0.5"))
        limiter.reset("admin", "10.0.0.5")
        self.assertFalse(limiter.is_blocked("admin", "10.0.0.5"))

        rlimiter = RefreshRateLimiter()
        from app.config import settings
        with patch.object(settings, "AUTH_REFRESH_RATE_LIMIT", 2):
            self.assertTrue(rlimiter.check_and_record("10.0.0.5"))
            self.assertTrue(rlimiter.check_and_record("10.0.0.5"))
            self.assertFalse(rlimiter.check_and_record("10.0.0.5"))

    def test_app_env_production_rejects_dev_placeholders(self):
        pytest.importorskip("pydantic_settings")
        from app.config import Settings

        s = Settings(
            APP_ENV="production",
            ENVIRONMENT="development",
            SECRET_KEY="dev-only-insecure-secret-key-do-not-use-in-prod-0123456789abcdef",
            FILE_ENCRYPTION_KEY="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            AI_PIPELINE_API_KEY="dev-only-ai-pipeline-key",
            DATABASE_URL="postgresql+asyncpg://postgres:dev-only-postgres-password@postgres:5432/cyber_audit",
        )
        with self.assertRaises(RuntimeError):
            s.validate_runtime_security()

    def test_jwt_strict_validation_and_argon2id_rehash(self):
        pytest.importorskip("jwt")
        pytest.importorskip("passlib")
        pytest.importorskip("pydantic_settings")
        import jwt
        from jwt import InvalidTokenError as JWTError
        from app.config import settings
        from app.utils.security import (
            hash_password,
            verify_password_with_rehash,
            create_access_token,
            create_refresh_token,
            decode_token,
        )

        with patch.object(settings, "SECRET_KEY", "x" * 64):
            tok = create_access_token({"sub": "00000000-0000-0000-0000-000000000001", "sid": "s1"})
            decoded = decode_token(tok)
            self.assertEqual(decoded["iss"], settings.JWT_ISSUER)
            self.assertEqual(decoded["aud"], settings.JWT_AUDIENCE)
            self.assertEqual(decoded["type"], "access")

            # Tampered signature rejected
            with self.assertRaises(JWTError):
                decode_token(tok[:-4] + "zzzz")

            for claim in ("iat", "sid"):
                incomplete = decoded.copy()
                del incomplete[claim]
                with self.subTest(missing=claim), self.assertRaises(jwt.MissingRequiredClaimError):
                    decode_token(jwt.encode(incomplete, settings.SECRET_KEY, algorithm=settings.ALGORITHM))

            for claim in ("iss", "aud"):
                invalid = {**decoded, claim: "wrong"}
                with self.subTest(invalid=claim), self.assertRaises(JWTError):
                    decode_token(jwt.encode(invalid, settings.SECRET_KEY, algorithm=settings.ALGORITHM))

            # Argon2id verifies cleanly without unnecessary rehash
            pw_hash = hash_password("StrongP@ssword123!")
            self.assertTrue(pw_hash.startswith("$argon2id$"))
            ok, needs_rehash = verify_password_with_rehash("StrongP@ssword123!", pw_hash)
            self.assertTrue(ok)
            self.assertFalse(needs_rehash)

    def test_audit_log_sanitizer_masks_secrets_and_pii(self):
        pytest.importorskip("sqlalchemy")
        pytest.importorskip("pydantic_settings")
        from app.services.audit_service import _sanitize_details

        cleaned = _sanitize_details({
            "email": "alice@example.com",
            "full_name": "Alice Security",
            "attempted_username": "admin_test",
            "refresh_token": "secret-tok",
            "nested": {"password": "hunter2", "role": "AUDITOR"},
        })
        self.assertEqual(cleaned["email"], "al***@example.com")
        self.assertEqual(cleaned["full_name"], "Al***")
        self.assertEqual(cleaned["attempted_username"], "ad***")
        self.assertEqual(cleaned["refresh_token"], "[REDACTED]")
        self.assertEqual(cleaned["nested"]["password"], "[REDACTED]")
        self.assertEqual(cleaned["nested"]["role"], "AUDITOR")

    def test_zip_service_rejects_nested_archives_and_corrupt_zips(self):
        pytest.importorskip("docx")
        pytest.importorskip("magic")
        pytest.importorskip("pydantic_settings")
        from app.services.zip_service import analyze_and_extract_zip

        nested_buf = io.BytesIO()
        with zipfile.ZipFile(nested_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("inner.zip", b"PK\x03\x04dummy")
        with self.assertRaises(ValueError):
            analyze_and_extract_zip(nested_buf.getvalue())

        with self.assertRaises(ValueError):
            analyze_and_extract_zip(b"PK\x03\x04corrupted")

    def test_agency_and_ownership_scoping_blocks_cross_user_and_cross_agency(self):
        pytest.importorskip("fastapi")
        pytest.importorskip("jwt")
        pytest.importorskip("passlib")
        pytest.importorskip("pydantic_settings")
        import uuid
        from types import SimpleNamespace
        from fastapi import HTTPException
        from app.dependencies import can_access_report, ensure_report_access, resolve_scoped_agency_and_owner

        ag1, ag2 = uuid.uuid4(), uuid.uuid4()
        u1, u2, u_admin = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
        role_auditor = SimpleNamespace(role=SimpleNamespace(role_name="AUDITOR"))
        role_admin = SimpleNamespace(role=SimpleNamespace(role_name="ADMIN"))

        auditor_ag1 = SimpleNamespace(user_id=u1, agency_id=ag1, roles=[role_auditor])
        auditor_no_ag = SimpleNamespace(user_id=u2, agency_id=None, roles=[role_auditor])
        admin_user = SimpleNamespace(user_id=u_admin, agency_id=None, roles=[role_admin])

        report_ag2_other = SimpleNamespace(uploaded_by=u_admin, agency_id=ag2)
        report_ag1_other = SimpleNamespace(uploaded_by=u_admin, agency_id=ag1)
        report_u2_owned = SimpleNamespace(uploaded_by=u2, agency_id=None)

        self.assertFalse(can_access_report(report_ag2_other, auditor_ag1))
        self.assertTrue(can_access_report(report_ag1_other, auditor_ag1))
        self.assertFalse(can_access_report(report_ag1_other, auditor_no_ag))
        self.assertTrue(can_access_report(report_u2_owned, auditor_no_ag))
        self.assertTrue(can_access_report(report_ag2_other, admin_user))

        with self.assertRaises(HTTPException):
            ensure_report_access(report_ag2_other, auditor_ag1)
        with self.assertRaises(HTTPException):
            resolve_scoped_agency_and_owner(auditor_ag1, ag2)
        self.assertEqual(resolve_scoped_agency_and_owner(auditor_ag1, ag1), (ag1, None))
        self.assertEqual(resolve_scoped_agency_and_owner(auditor_no_ag, None), (None, u2))
        self.assertEqual(resolve_scoped_agency_and_owner(admin_user, ag2), (ag2, None))

    def test_refresh_request_accepts_empty_cookie_body(self):
        pytest.importorskip("pydantic")
        from app.schemas.auth import RefreshRequest

        req = RefreshRequest()
        assert req.model_dump() == {}

    def test_csrf_cookie_path_allows_spa_document_cookie_on_reload(self):
        pytest.importorskip("fastapi")
        from fastapi import Response
        from starlette.requests import Request
        from app.routers.auth import _set_auth_cookies

        scope = {"type": "http", "scheme": "https", "method": "POST", "path": "/api/auth/login", "headers": []}
        req = Request(scope)
        resp = Response()
        _set_auth_cookies(resp, req, "rt-dummy", "csrf-dummy")
        set_cookies = [v.decode("utf-8") for k, v in resp.raw_headers if k.lower() == b"set-cookie"]
        rt_hdr = next(h for h in set_cookies if h.startswith("ca_refresh_token="))
        csrf_hdr = next(h for h in set_cookies if h.startswith("ca_csrf_token="))
        self.assertIn("HttpOnly", rt_hdr)
        self.assertIn("Path=/api/auth", rt_hdr)
        self.assertIn("Path=/;", csrf_hdr)
        self.assertNotIn("HttpOnly", csrf_hdr)

    def test_security_event_metadata_column_and_migration_reconciliation(self):
        pytest.importorskip("sqlalchemy")
        import os
        from app.models.audit import SecurityEvent

        col_names = {col.name for col in SecurityEvent.__table__.columns}
        self.assertIn("metadata", col_names)
        self.assertNotIn("event_metadata", col_names)

        mig_path = os.path.abspath(
            os.path.join(
                os.path.dirname(__file__),
                "..",
                "alembic",
                "versions",
                "h2i3j4k5l6m7_align_security_events_metadata_column.py",
            )
        )
        self.assertTrue(os.path.isfile(mig_path))
        with open(mig_path, "r", encoding="utf-8") as fh:
            mig_src = fh.read()
        self.assertIn('down_revision: Union[str, None] = "g1h2i3j4k5l6"', mig_src)
        self.assertIn('new_column_name="metadata"', mig_src)

    def test_failed_login_returns_401_and_audit_uses_savepoint(self):
        pytest.importorskip("fastapi")
        import asyncio
        from unittest.mock import AsyncMock, MagicMock, patch
        from fastapi import HTTPException, Response
        from starlette.requests import Request
        from app.routers.auth import login
        from app.schemas.auth import LoginRequest
        from app.services import audit_service

        class _Savepoint:
            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

        mock_db = MagicMock()
        mock_db.begin_nested = MagicMock(return_value=_Savepoint())
        mock_db.add = MagicMock()
        mock_db.flush = AsyncMock(side_effect=RuntimeError("simulated db error"))

        res = asyncio.run(
            audit_service.create_audit_log(
                mock_db,
                action="USER_LOGIN_FAILED",
                status="FAILED",
                details={"reason": "Invalid credentials"},
            )
        )
        self.assertIsNone(res)
        mock_db.begin_nested.assert_called_once()

        # Verify /login invalid credentials returns 401 and does not raise 500
        scope = {"type": "http", "scheme": "https", "method": "POST", "path": "/api/auth/login", "headers": []}
        req = Request(scope)
        resp = Response()
        login_db = MagicMock()
        login_db.commit = AsyncMock()
        with patch("app.routers.auth.auth_service.authenticate_user", AsyncMock(return_value=None)), patch(
            "app.routers.auth.audit_service.create_audit_log", AsyncMock(return_value=None)
        ) as audit_mock:
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    login(
                        request=req,
                        response=resp,
                        login_data=LoginRequest(username="nonexistent_test_user", password="WrongPassword123!"),
                        db=login_db,
                    )
                )
        self.assertEqual(ctx.exception.status_code, 401)
        audit_mock.assert_awaited_once()
        login_db.commit.assert_awaited_once()

    def test_analytics_get_trend_avoids_postgres_grouping_error(self):
        pytest.importorskip("sqlalchemy")
        import asyncio
        from datetime import datetime, timezone
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, MagicMock
        from sqlalchemy.dialects import postgresql
        from app.services import analytics_service

        captured_queries = []

        class _Result:
            def all(self):
                return [SimpleNamespace(month_bucket=datetime(2026, 9, 1, tzinfo=timezone.utc), count=42)]

        async def _fake_execute(query):
            captured_queries.append(query)
            return _Result()

        mock_db = MagicMock()
        mock_db.execute = AsyncMock(side_effect=_fake_execute)
        rows = asyncio.run(analytics_service.get_trend(mock_db))
        self.assertEqual(rows, [{"month": "2026-09", "count": 42}])
        self.assertEqual(len(captured_queries), 1)
        compiled_sql = str(captured_queries[0].compile(dialect=postgresql.dialect()))
        # SELECT must not wrap date_trunc in to_char with separate bind params from GROUP BY
        self.assertNotIn("to_char(", compiled_sql.lower())
        self.assertIn("GROUP BY date_trunc(", compiled_sql)
