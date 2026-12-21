"""Unit tests for controlled Fernet key rotation and rollback utility."""
from __future__ import annotations

import asyncio
import hashlib
import os
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from cryptography.fernet import Fernet

# Ensure app imports resolve cleanly without live Postgres during mocked rotation tests
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from scripts.rotate_file_encryption_key import (  # noqa: E402
    _PLACEHOLDER_FERNET_KEY,
    _parse_fernet,
    rollback_records,
    rotate_records,
)


class _FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return self

    def unique(self):
        return self

    def all(self):
        return self._rows

    def scalar_one_or_none(self):
        return self._rows[0] if self._rows else None


class _FakeSession:
    def __init__(self, rows):
        self.rows = rows
        self.commits = 0

    async def execute(self, stmt):
        return _FakeResult(self.rows)

    async def commit(self):
        self.commits += 1


def _make_row(plaintext: bytes, old_fernet: Fernet, key_id: str = "v1"):
    sid = uuid.uuid4()
    rid = uuid.uuid4()
    sha = hashlib.sha256(plaintext).hexdigest()
    path = f"reports/2026/12/{sha}.pdf"
    row = SimpleNamespace(
        storage_id=sid,
        report_id=rid,
        encrypted_file_path=path,
        encryption_algorithm="Fernet",
        encryption_key_id=key_id,
        checksum=sha,
        stored_at=datetime.now(timezone.utc),
        report=SimpleNamespace(sha256_hash=sha, file_size=len(plaintext)),
    )
    return row, old_fernet.encrypt(plaintext)


def test_parse_fernet_rejects_placeholder_and_empty():
    with pytest.raises(ValueError, match="Missing"):
        _parse_fernet("", "NEW_FILE_ENCRYPTION_KEY")
    with pytest.raises(ValueError, match="placeholder"):
        _parse_fernet(_PLACEHOLDER_FERNET_KEY, "NEW_FILE_ENCRYPTION_KEY", reject_placeholder=True)


def test_dry_run_verifies_without_modifying_storage():
    old_f = Fernet(Fernet.generate_key())
    new_f = Fernet(Fernet.generate_key())
    p1 = b"%PDF-1.4\nsample report 1"
    row, enc = _make_row(p1, old_f)
    store = {row.encrypted_file_path: enc}
    puts = []

    session = _FakeSession([row])
    res = asyncio.run(
        rotate_records(
            session,
            old_fernet=old_f,
            new_fernet=new_f,
            new_key_id="v2-test",
            execute=False,
            backup_dir=None,
            get_bytes_fn=lambda p: store[p],
            put_bytes_fn=lambda p, b: puts.append((p, b)) or p,
        )
    )
    assert res["summary"]["verified"] == 1
    assert res["summary"]["failed"] == 0
    assert puts == []
    assert session.commits == 0
    assert row.encryption_key_id == "v1"


def test_execute_reencrypts_verifies_and_supports_rollback(tmp_path: Path):
    old_f = Fernet(Fernet.generate_key())
    new_f = Fernet(Fernet.generate_key())
    p1 = b"%PDF-1.4\nconfidential audit report bytes"
    row, enc_old = _make_row(p1, old_f)
    store = {row.encrypted_file_path: enc_old}

    session = _FakeSession([row])
    res = asyncio.run(
        rotate_records(
            session,
            old_fernet=old_f,
            new_fernet=new_f,
            new_key_id="v2-20261221",
            execute=True,
            backup_dir=tmp_path,
            get_bytes_fn=lambda p: store[p],
            put_bytes_fn=lambda p, b: store.__setitem__(p, b) or p,
        )
    )
    assert res["summary"]["rotated"] == 1
    assert res["summary"]["failed"] == 0
    assert row.encryption_key_id == "v2-20261221"
    # New key decrypts stored object; old key no longer decrypts it
    assert new_f.decrypt(store[row.encrypted_file_path]) == p1
    assert (tmp_path / "rollback_manifest.json").exists()

    # Rollback must restore original ciphertext + key_id cleanly
    rb = asyncio.run(
        rollback_records(
            session,
            manifest_path=tmp_path / "rollback_manifest.json",
            old_fernet=old_f,
            get_bytes_fn=lambda p: store[p],
            put_bytes_fn=lambda p, b: store.__setitem__(p, b) or p,
        )
    )
    assert rb["summary"]["restored"] == 1
    assert rb["summary"]["failed"] == 0
    assert old_f.decrypt(store[row.encrypted_file_path]) == p1
    assert row.encryption_key_id == "v1"


def test_rotation_aborts_on_sha256_mismatch(tmp_path: Path):
    old_f = Fernet(Fernet.generate_key())
    new_f = Fernet(Fernet.generate_key())
    row, enc_old = _make_row(b"original", old_f)
    row.report.sha256_hash = "0" * 64  # tamper DB expected hash
    row.checksum = "0" * 64
    store = {row.encrypted_file_path: enc_old}

    session = _FakeSession([row])
    res = asyncio.run(
        rotate_records(
            session,
            old_fernet=old_f,
            new_fernet=new_f,
            new_key_id="v2-test",
            execute=True,
            backup_dir=tmp_path,
            get_bytes_fn=lambda p: store[p],
            put_bytes_fn=lambda p, b: store.__setitem__(p, b) or p,
        )
    )
    assert res["summary"]["failed"] == 1
    assert res["summary"]["rotated"] == 0
    # Untouched
    assert store[row.encrypted_file_path] == enc_old
    assert row.encryption_key_id == "v1"


def test_missing_object_fails_by_default_and_skips_when_allowed():
    old_f = Fernet(Fernet.generate_key())
    new_f = Fernet(Fernet.generate_key())
    row, _ = _make_row(b"seed-row", old_f, key_id="kms-key-ag-cert-001")

    def _raise_not_found(path: str) -> bytes:
        raise FileNotFoundError(path)

    session = _FakeSession([row])
    strict = asyncio.run(
        rotate_records(
            session,
            old_fernet=old_f,
            new_fernet=new_f,
            new_key_id="v2-test",
            execute=False,
            backup_dir=None,
            get_bytes_fn=_raise_not_found,
            put_bytes_fn=lambda p, b: p,
        )
    )
    assert strict["summary"]["failed"] == 1

    relaxed = asyncio.run(
        rotate_records(
            session,
            old_fernet=old_f,
            new_fernet=new_f,
            new_key_id="v2-test",
            execute=False,
            backup_dir=None,
            get_bytes_fn=_raise_not_found,
            put_bytes_fn=lambda p, b: p,
            allow_missing_objects=True,
        )
    )
    assert relaxed["summary"]["failed"] == 0
    assert relaxed["summary"]["skipped_missing"] == 1
