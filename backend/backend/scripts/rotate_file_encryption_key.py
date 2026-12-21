"""Controlled Fernet encryption-key rotation and SeaweedFS re-encryption utility.

Safety properties:
- Never accepts raw cryptographic keys via CLI arguments (env vars only).
- Defaults to read-only verification (--dry-run) unless --execute or --rollback is passed.
- Rejects placeholder or identical target keys before touching storage.
- Downloads ciphertext, decrypts, verifies plaintext SHA-256 against Report.sha256_hash /
  FileStorage.checksum, backs up original ciphertext to --backup-dir, uploads new ciphertext,
  re-downloads and re-verifies decryption + SHA-256, and updates FileStorage.encryption_key_id.
- Supports --rollback from the backup manifest without data loss.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import os
import sys
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import select
from sqlalchemy.orm import joinedload


_PLACEHOLDER_FERNET_KEY = base64.b64encode(b"12345678901234567890123456789012").decode()


@dataclass
class RecordResult:
    storage_id: str
    report_id: str
    object_path: str
    status: str  # verified | rotated | already_rotated | rolled_back | failed
    previous_key_id: Optional[str]
    new_key_id: Optional[str]
    sha256_verified: bool
    detail: str = ""


def _parse_fernet(raw_key: Optional[str], env_name: str, *, reject_placeholder: bool = False) -> Fernet:
    val = (raw_key or "").strip()
    if not val:
        raise ValueError(f"Missing required environment variable: {env_name}")
    if reject_placeholder and val == _PLACEHOLDER_FERNET_KEY:
        raise ValueError(f"{env_name} cannot be the development placeholder key.")
    try:
        return Fernet(val.encode("utf-8"))
    except Exception as exc:
        raise ValueError(f"{env_name} is not a valid Fernet key: {exc}") from exc


async def rotate_records(
    session,
    *,
    old_fernet: Fernet,
    new_fernet: Fernet,
    new_key_id: str,
    execute: bool,
    backup_dir: Optional[Path],
    get_bytes_fn: Callable[[str], bytes],
    put_bytes_fn: Callable[[str, bytes], str],
    allow_missing_objects: bool = False,
    limit: Optional[int] = None,
) -> dict:
    from app.models.report import FileStorage  # local import for testability without eager engine init

    stmt = (
        select(FileStorage)
        .options(joinedload(FileStorage.report))
        .order_by(FileStorage.stored_at.asc())
    )
    if limit is not None:
        stmt = stmt.limit(limit)

    res = await session.execute(stmt)
    rows = res.scalars().unique().all()

    manifest_entries: list[dict] = []
    results: list[RecordResult] = []
    summary = {
        "mode": "execute" if execute else "dry-run",
        "total": len(rows),
        "verified": 0,
        "rotated": 0,
        "already_rotated": 0,
        "skipped_missing": 0,
        "failed": 0,
        "new_key_id": new_key_id,
    }

    if execute:
        if backup_dir is None:
            raise ValueError("--backup-dir is required in --execute mode")
        (backup_dir / "objects").mkdir(parents=True, exist_ok=True)

    for row in rows:
        obj_path = row.encrypted_file_path
        expected_sha = (row.report.sha256_hash if row.report else None) or row.checksum
        expected_size = row.report.file_size if row.report else None
        prev_key_id = row.encryption_key_id

        try:
            ciphertext = get_bytes_fn(obj_path)
        except FileNotFoundError as exc:
            if allow_missing_objects:
                summary["skipped_missing"] += 1
                results.append(
                    RecordResult(
                        storage_id=str(row.storage_id),
                        report_id=str(row.report_id),
                        object_path=obj_path,
                        status="skipped_missing",
                        previous_key_id=prev_key_id,
                        new_key_id=prev_key_id,
                        sha256_verified=False,
                        detail=f"missing object skipped: {exc}",
                    )
                )
            else:
                summary["failed"] += 1
                results.append(
                    RecordResult(
                        storage_id=str(row.storage_id),
                        report_id=str(row.report_id),
                        object_path=obj_path,
                        status="failed",
                        previous_key_id=prev_key_id,
                        new_key_id=prev_key_id,
                        sha256_verified=False,
                        detail=f"fetch failed: {exc}",
                    )
                )
            continue
        except Exception as exc:
            summary["failed"] += 1
            results.append(
                RecordResult(
                    storage_id=str(row.storage_id),
                    report_id=str(row.report_id),
                    object_path=obj_path,
                    status="failed",
                    previous_key_id=prev_key_id,
                    new_key_id=prev_key_id,
                    sha256_verified=False,
                    detail=f"fetch failed: {exc}",
                )
            )
            continue

        plaintext: Optional[bytes] = None
        used_key = "old"
        try:
            plaintext = old_fernet.decrypt(ciphertext)
        except InvalidToken:
            try:
                plaintext = new_fernet.decrypt(ciphertext)
                used_key = "new"
            except InvalidToken:
                summary["failed"] += 1
                results.append(
                    RecordResult(
                        storage_id=str(row.storage_id),
                        report_id=str(row.report_id),
                        object_path=obj_path,
                        status="failed",
                        previous_key_id=prev_key_id,
                        new_key_id=prev_key_id,
                        sha256_verified=False,
                        detail="ciphertext could not be decrypted with old or new key",
                    )
                )
                continue

        actual_sha = hashlib.sha256(plaintext).hexdigest()
        sha_ok = expected_sha is not None and actual_sha == expected_sha
        size_ok = expected_size is None or len(plaintext) == expected_size
        if not sha_ok or not size_ok:
            summary["failed"] += 1
            results.append(
                RecordResult(
                    storage_id=str(row.storage_id),
                    report_id=str(row.report_id),
                    object_path=obj_path,
                    status="failed",
                    previous_key_id=prev_key_id,
                    new_key_id=prev_key_id,
                    sha256_verified=sha_ok,
                    detail=f"integrity mismatch (sha_ok={sha_ok}, size_ok={size_ok})",
                )
            )
            continue

        if used_key == "new":
            summary["already_rotated"] += 1
            if execute and row.encryption_key_id != new_key_id:
                row.encryption_key_id = new_key_id
                await session.commit()
            results.append(
                RecordResult(
                    storage_id=str(row.storage_id),
                    report_id=str(row.report_id),
                    object_path=obj_path,
                    status="already_rotated",
                    previous_key_id=prev_key_id,
                    new_key_id=new_key_id if execute else prev_key_id,
                    sha256_verified=True,
                    detail="already encrypted with target key",
                )
            )
            continue

        if not execute:
            summary["verified"] += 1
            results.append(
                RecordResult(
                    storage_id=str(row.storage_id),
                    report_id=str(row.report_id),
                    object_path=obj_path,
                    status="verified",
                    previous_key_id=prev_key_id,
                    new_key_id=new_key_id,
                    sha256_verified=True,
                    detail="dry-run decrypt + SHA-256 verified",
                )
            )
            continue

        # Execute mode: persist local encrypted backup before overwriting SeaweedFS object
        safe_backup_rel = Path("objects") / f"{row.storage_id}.enc"
        (backup_dir / safe_backup_rel).write_bytes(ciphertext)
        manifest_entries.append(
            {
                "storage_id": str(row.storage_id),
                "report_id": str(row.report_id),
                "object_path": obj_path,
                "backup_file": str(safe_backup_rel).replace("\\", "/"),
                "previous_key_id": prev_key_id,
                "previous_algorithm": row.encryption_algorithm,
                "expected_sha256": expected_sha,
            }
        )

        new_ciphertext = new_fernet.encrypt(plaintext)
        put_bytes_fn(obj_path, new_ciphertext)

        # Immediate post-write verification read
        re_fetched = get_bytes_fn(obj_path)
        re_plain = new_fernet.decrypt(re_fetched)
        if hashlib.sha256(re_plain).hexdigest() != actual_sha:
            # Attempt immediate restore of this single object before failing
            put_bytes_fn(obj_path, ciphertext)
            summary["failed"] += 1
            results.append(
                RecordResult(
                    storage_id=str(row.storage_id),
                    report_id=str(row.report_id),
                    object_path=obj_path,
                    status="failed",
                    previous_key_id=prev_key_id,
                    new_key_id=prev_key_id,
                    sha256_verified=False,
                    detail="post-write verification failed; original object restored",
                )
            )
            continue

        row.encryption_key_id = new_key_id
        row.encryption_algorithm = "Fernet"
        await session.commit()

        summary["rotated"] += 1
        results.append(
            RecordResult(
                storage_id=str(row.storage_id),
                report_id=str(row.report_id),
                object_path=obj_path,
                status="rotated",
                previous_key_id=prev_key_id,
                new_key_id=new_key_id,
                sha256_verified=True,
                detail="re-encrypted and verified",
            )
        )

    if execute and backup_dir is not None:
        manifest_path = backup_dir / "rollback_manifest.json"
        manifest_path.write_text(
            json.dumps(
                {
                    "created_at": datetime.now(timezone.utc).isoformat(),
                    "new_key_id": new_key_id,
                    "entries": manifest_entries,
                },
                indent=2,
            ),
            encoding="utf-8",
        )

    return {"summary": summary, "results": [asdict(r) for r in results]}


async def rollback_records(
    session,
    *,
    manifest_path: Path,
    old_fernet: Fernet,
    get_bytes_fn: Callable[[str], bytes],
    put_bytes_fn: Callable[[str, bytes], str],
) -> dict:
    from app.models.report import FileStorage

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    base_dir = manifest_path.parent
    entries = manifest.get("entries", [])
    restored = 0
    failed = 0
    details: list[dict] = []

    for entry in entries:
        backup_file = base_dir / entry["backup_file"]
        obj_path = entry["object_path"]
        expected_sha = entry.get("expected_sha256")
        try:
            old_ciphertext = backup_file.read_bytes()
            plain = old_fernet.decrypt(old_ciphertext)
            if expected_sha and hashlib.sha256(plain).hexdigest() != expected_sha:
                raise ValueError("backup file SHA-256 verification failed")

            put_bytes_fn(obj_path, old_ciphertext)
            re_read = get_bytes_fn(obj_path)
            if hashlib.sha256(old_fernet.decrypt(re_read)).hexdigest() != hashlib.sha256(plain).hexdigest():
                raise ValueError("post-rollback SeaweedFS verification failed")

            row = (
                await session.execute(
                    select(FileStorage).where(FileStorage.storage_id == entry["storage_id"])
                )
            ).scalar_one_or_none()
            if row is not None:
                row.encryption_key_id = entry.get("previous_key_id")
                row.encryption_algorithm = entry.get("previous_algorithm") or "Fernet"
                await session.commit()

            restored += 1
            details.append({"object_path": obj_path, "status": "rolled_back"})
        except Exception as exc:
            failed += 1
            details.append({"object_path": obj_path, "status": "failed", "detail": str(exc)})

    return {"summary": {"mode": "rollback", "total": len(entries), "restored": restored, "failed": failed}, "results": details}


def main() -> int:
    parser = argparse.ArgumentParser(description="Rotate CyberAudit FILE_ENCRYPTION_KEY safely.")
    parser.add_argument("--old-key-env", default="OLD_FILE_ENCRYPTION_KEY")
    parser.add_argument("--new-key-env", default="NEW_FILE_ENCRYPTION_KEY")
    parser.add_argument("--new-key-id", default=f"v2-{datetime.now(timezone.utc).strftime('%Y%m%d')}")
    parser.add_argument("--backup-dir", default="")
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--allow-missing-objects", action="store_true", help="Skip 404 seed/metadata rows without object bytes in SeaweedFS instead of failing.")
    parser.add_argument("--report-json", default="")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="Verify decryption and SHA-256 without writing.")
    mode.add_argument("--execute", action="store_true", help="Perform backup, re-encryption, and DB update.")
    mode.add_argument("--rollback", default="", metavar="MANIFEST_JSON", help="Restore prior ciphertext from rollback_manifest.json.")
    args = parser.parse_args()

    from app.database import AsyncSessionLocal
    from app.utils.seaweedfs_utils import get_file_bytes, upload_file

    old_raw = os.environ.get(args.old_key_env) or os.environ.get("FILE_ENCRYPTION_KEY")
    old_fernet = _parse_fernet(old_raw, args.old_key_env)

    async def _run():
        async with AsyncSessionLocal() as session:
            if args.rollback:
                return await rollback_records(
                    session,
                    manifest_path=Path(args.rollback),
                    old_fernet=old_fernet,
                    get_bytes_fn=get_file_bytes,
                    put_bytes_fn=upload_file,
                )

            new_raw = os.environ.get(args.new_key_env)
            if args.execute:
                if (new_raw or "").strip() == (old_raw or "").strip():
                    raise ValueError("New key must differ from old key when --execute is specified.")
                new_fernet = _parse_fernet(new_raw, args.new_key_env, reject_placeholder=True)
            else:
                new_fernet = _parse_fernet(new_raw, args.new_key_env) if new_raw else old_fernet

            backup_dir = Path(args.backup_dir) if args.backup_dir else None
            if args.execute and backup_dir is None:
                stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                backup_dir = Path(f"/tmp/key_rotation_backup_{stamp}")

            return await rotate_records(
                session,
                old_fernet=old_fernet,
                new_fernet=new_fernet,
                new_key_id=args.new_key_id,
                execute=args.execute,
                backup_dir=backup_dir,
                get_bytes_fn=get_file_bytes,
                put_bytes_fn=upload_file,
                allow_missing_objects=args.allow_missing_objects,
                limit=args.limit,
            )

    report = asyncio.run(_run())
    if args.report_json:
        Path(args.report_json).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report["summary"], indent=2))
    return 1 if report["summary"]["failed"] > 0 else 0


if __name__ == "__main__":
    sys.exit(main())
