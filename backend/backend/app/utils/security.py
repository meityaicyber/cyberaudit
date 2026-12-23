import hashlib
import hmac
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any

import jwt
from jwt import InvalidTokenError as JWTError
from passlib.hash import argon2

try:
    from passlib.hash import bcrypt as _legacy_bcrypt
except Exception:  # pragma: no cover - optional legacy verifier
    _legacy_bcrypt = None

from app.config import settings

ALLOWED_JWT_ALGORITHMS = ("HS256", "HS384", "HS512")


def hash_password(password: str) -> str:
    """Hash a password using Argon2id."""
    return argon2.using(type="ID").hash(password)


def verify_password_with_rehash(plain_password: str, hashed_password: str) -> tuple[bool, bool]:
    """Verify password against Argon2id or legacy bcrypt and signal whether re-hashing is needed."""
    if not plain_password or not hashed_password:
        return False, False
    if hashed_password.startswith("$argon2"):
        try:
            if not argon2.verify(plain_password, hashed_password):
                return False, False
            needs_rehash = not hashed_password.startswith("$argon2id$") or argon2.needs_update(hashed_password)
            return True, needs_rehash
        except Exception:
            return False, False

    if hashed_password.startswith(("$2a$", "$2b$", "$2y$")) and _legacy_bcrypt is not None:
        try:
            if _legacy_bcrypt.verify(plain_password, hashed_password):
                return True, True
        except Exception:
            return False, False

    return False, False


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a password against its Argon2id or supported legacy hash."""
    valid, _ = verify_password_with_rehash(plain_password, hashed_password)
    return valid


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
            "iss": settings.JWT_ISSUER,
            "aud": settings.JWT_AUDIENCE,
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
            "iss": settings.JWT_ISSUER,
            "aud": settings.JWT_AUDIENCE,
            "type": "refresh",
        }
    )
    return jwt.encode(to_encode, settings.get_jwt_secret(), algorithm=_get_signing_algorithm())


def decode_token(token: str) -> Dict[str, Any]:
    """Decode and strictly validate a JWT token. Raises JWTError on failure."""
    alg = _get_signing_algorithm()
    return jwt.decode(
        token,
        settings.get_jwt_secret(),
        algorithms=[alg],
        issuer=settings.JWT_ISSUER,
        audience=settings.JWT_AUDIENCE,
        options={"require": ["exp", "iat", "sid", "sub", "type", "jti", "iss", "aud"]},
    )


def hash_token(token: str) -> str:
    """Hash a token for storage using SHA-256."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def constant_time_equals(a: str, b: str) -> bool:
    """Compare two strings in constant time."""
    if not isinstance(a, str) or not isinstance(b, str):
        return False
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
