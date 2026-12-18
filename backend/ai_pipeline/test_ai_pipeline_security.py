import io
import os
from unittest.mock import patch

import pytest


def test_ai_pipeline_requires_api_key_in_production_and_validates_report_id():
    fastapi = pytest.importorskip("fastapi")
    testclient = pytest.importorskip("fastapi.testclient")
    assert fastapi is not None

    import main as ai_main

    client = testclient.TestClient(ai_main.app)

    # 1. Fail closed in production when AI_PIPELINE_API_KEY is missing
    with patch.object(ai_main, "_ENVIRONMENT", "production"), patch.dict(os.environ, {"AI_PIPELINE_API_KEY": ""}, clear=False):
        resp = client.post(
            "/run",
            data={"report_id": "1234"},
            files={"file": ("report.pdf", b"%PDF-1.4 test", "application/pdf")},
        )
        assert resp.status_code == 503

    # 2. Reject invalid or missing X-API-Key when configured
    with patch.dict(os.environ, {"AI_PIPELINE_API_KEY": "super-secret-internal-key"}, clear=False):
        resp = client.post(
            "/run",
            data={"report_id": "1234"},
            files={"file": ("report.pdf", b"%PDF-1.4 test", "application/pdf")},
        )
        assert resp.status_code == 401

        # 3. Reject path traversal in report_id even with valid API key
        resp_bad_id = client.post(
            "/run",
            headers={"X-API-Key": "super-secret-internal-key"},
            data={"report_id": "../etc/passwd"},
            files={"file": ("report.pdf", b"%PDF-1.4 test", "application/pdf")},
        )
        assert resp_bad_id.status_code == 400

        # 4. Reject unsupported file extensions
        resp_bad_ext = client.post(
            "/run",
            headers={"X-API-Key": "super-secret-internal-key"},
            data={"report_id": "rep-123"},
            files={"file": ("payload.exe", b"MZ\x90\x00", "application/octet-stream")},
        )
        assert resp_bad_ext.status_code == 400

        # 5. Reject oversized upload
        with patch.object(ai_main, "_MAX_FILE_SIZE_MB", 0):
            resp_big = client.post(
                "/run",
                headers={"X-API-Key": "super-secret-internal-key"},
                data={"report_id": "rep-123"},
                files={"file": ("report.pdf", b"%PDF-1.4 " + b"A" * 64, "application/pdf")},
            )
            assert resp_big.status_code == 413


def test_ai_pipeline_redacts_secrets_and_verifies_manifest(tmp_path):
    fastapi = pytest.importorskip("fastapi")
    assert fastapi is not None
    import json
    import main as ai_main

    redacted = ai_main._redact_log_message("Header Authorization: Bearer abc.def.ghi AI_PIPELINE_API_KEY=secret123")
    assert "abc.def.ghi" not in redacted
    assert "secret123" not in redacted
    assert "[REDACTED]" in redacted

    bad_manifest = tmp_path / "manifest.json"
    bad_manifest.write_text(
        json.dumps({"models": {"nemotron-3-nano-omni": {"local_folder": "nemotron", "files": [{"path": "../../bad.bin", "size": 1, "sha256": "0" * 64}]}}}),
        encoding="utf-8",
    )
    with patch.dict(os.environ, {"R2J_MODEL_MANIFEST": str(bad_manifest), "VERIFY_MODEL_MANIFEST": "true"}, clear=False):
        with pytest.raises(RuntimeError, match="integrity check failed"):
            ai_main.verify_model_integrity_on_startup()
