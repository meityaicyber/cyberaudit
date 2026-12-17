import hashlib
import hmac
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any

from jose import jwt, JWTError
from passlib.hash import argon2

from app.config import settings

ALLOWED_JWT_ALGORITHMS = ("HS256", "HS384", "HS512")


def hash_password(password: str) -> str:
    """Hash a password using Argon2id."""
    return argon2.using(type="ID").hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a password against its Argon2 hash."""
    if not plain_password or not hashed_password:
        return False
    try:
        return argon2.verify(plain_password, hashed_password)
    except Exception:
        return False


def _get_signing_algorithm() -> str:
    alg = settings.ALGORITHM.upper()
    if alg not in ALLOWED_JWT_ALGORITHMS:
        raise ValueError(f"Unsupported JWT signing algorithm: {settings.ALGORITHM}")
    return alg


def create_access_token(
    data: Dict[str, Any], expires_delta: Optional[timedelta] = None
) -> str:
    """Create a JWT access token."""
    to_encode = data.copy()
    now = datetime.now(timezone.utc)
    expire = now + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update(
        {
            "iat": now,
            "exp": expire,
            "jti": str(uuid.uuid4()),
            "iss": "cyber-audit-backend",
            "type": "access",
        }
    )
    return jwt.encode(to_encode, settings.get_jwt_secret(), algorithm=_get_signing_algorithm())


def create_refresh_token(
    data: Dict[str, Any], expires_delta: Optional[timedelta] = None
) -> str:
    """Create a JWT refresh token."""
    to_encode = data.copy()
    now = datetime.now(timezone.utc)
    expire = now + (
        expires_delta or timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    )
    to_encode.update(
        {
            "iat": now,
            "exp": expire,
            "jti": str(uuid.uuid4()),
            "iss": "cyber-audit-backend",
            "type": "refresh",
        }
    )
    return jwt.encode(to_encode, settings.get_jwt_secret(), algorithm=_get_signing_algorithm())


def decode_token(token: str) -> Dict[str, Any]:
    """Decode and validate a JWT token. Raises JWTError on failure."""
    alg = _get_signing_algorithm()
    return jwt.decode(
        token,
        settings.get_jwt_secret(),
        algorithms=[alg],
        options={"require": ["exp", "sub", "type"]},
    )


def hash_token(token: str) -> str:
    """Hash a token for storage using SHA-256."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def constant_time_equals(a: str, b: str) -> bool:
    """Compare two strings in constant time."""
    if not isinstance(a, str) or not isinstance(b, str):
        return False
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
