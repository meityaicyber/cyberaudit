import logging
import posixpath
import httpx
from app.config import settings

logger = logging.getLogger(__name__)


def _validate_object_path(object_name: str) -> str:
    """Validate that a SeaweedFS object path has no traversal, query smuggling, or control chars."""
    if not isinstance(object_name, str) or not object_name.strip():
        raise ValueError("Invalid SeaweedFS object path")
    cleaned = object_name.strip().replace("\\", "/")
    if any(ch in cleaned for ch in ("\x00", "\r", "\n", "?", "#")) or "://" in cleaned:
        raise ValueError("Invalid characters in SeaweedFS object path")
    parts = [p for p in cleaned.split("/") if p and p != "."]
    if not parts or any(p == ".." for p in parts):
        raise ValueError("Path traversal detected in SeaweedFS object path")
    normalized = posixpath.normpath("/".join(parts))
    if normalized.startswith("..") or normalized == ".":
        raise ValueError("Invalid SeaweedFS object path")
    return normalized


def _filer_url(object_name: str) -> str:
    """Build full SeaweedFS Filer URL for a validated object path."""
    base = settings.SEAWEEDFS_FILER_URL.rstrip("/")
    safe_path = _validate_object_path(object_name)
    return f"{base}/{safe_path}"


def upload_file(object_name: str, file_bytes: bytes, content_type: str = "application/octet-stream") -> str:
    """Uploads bytes to SeaweedFS Filer and returns the validated object name."""
    safe_path = _validate_object_path(object_name)
    url = _filer_url(safe_path)
    files = {"file": (safe_path.split("/")[-1], file_bytes, content_type)}
    response = httpx.post(url, files=files, timeout=60.0)
    response.raise_for_status()
    return safe_path


def get_file_bytes(object_name: str) -> bytes:
    """Downloads a file from SeaweedFS Filer and returns its bytes."""
    safe_path = _validate_object_path(object_name)
    url = _filer_url(safe_path)
    response = httpx.get(url, timeout=60.0)
    if response.status_code == 404:
        raise FileNotFoundError(f"File not found in SeaweedFS: {safe_path}")
    response.raise_for_status()
    return response.content


def delete_file(object_name: str) -> bool:
    """Deletes a file from SeaweedFS Filer."""
    try:
        url = _filer_url(object_name)
        response = httpx.delete(url, timeout=30.0)
        response.raise_for_status()
        return True
    except Exception as e:
        logger.warning("Error deleting object from SeaweedFS: %s", e)
        return False


def delete_dir(dir_path: str) -> bool:
    """Deletes a directory recursively from SeaweedFS Filer."""
    try:
        url = f"{_filer_url(dir_path)}?recursive=true&ignoreRecursiveError=true"
        response = httpx.delete(url, timeout=30.0)
        response.raise_for_status()
        return True
    except Exception as e:
        logger.warning("Error deleting directory from SeaweedFS: %s", e)
        return False
