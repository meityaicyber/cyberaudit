import logging
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from threading import Lock
from typing import Optional

from sqlalchemy import select, delete
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import settings
from app.models.user import User, Role, UserRole, UserSession
from app.utils.security import (
    hash_password,
    verify_password,
    verify_password_with_rehash,
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_token,
    constant_time_equals,
)

logger = logging.getLogger(__name__)


class LoginRateLimiter:
    """Sliding-window brute-force limiter per (username, ip) and per ip."""

    def __init__(self, max_entries: int = 10000):
        self._attempts: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()
        self._max_entries = max_entries

    def _prune(self, dq: deque[float], cutoff: float) -> None:
        while dq and dq[0] < cutoff:
            dq.popleft()

    def is_blocked(self, username: str, ip_address: Optional[str]) -> bool:
        now = time.monotonic()
        window = max(60, settings.AUTH_LOCKOUT_WINDOW_MINUTES * 60)
        cutoff = now - window
        threshold = max(1, settings.AUTH_LOCKOUT_THRESHOLD)
        ip_key = f"ip:{ip_address or 'unknown'}"
        user_key = f"user:{username.strip().lower()}:{ip_address or 'unknown'}"

        with self._lock:
            self._prune(self._attempts[user_key], cutoff)
            self._prune(self._attempts[ip_key], cutoff)
            if len(self._attempts[user_key]) >= threshold:
                return True
            if len(self._attempts[ip_key]) >= threshold * 4:
                return True
        return False

    def record_failure(self, username: str, ip_address: Optional[str]) -> None:
        now = time.monotonic()
        window = max(60, settings.AUTH_LOCKOUT_WINDOW_MINUTES * 60)
        cutoff = now - window
        ip_key = f"ip:{ip_address or 'unknown'}"
        user_key = f"user:{username.strip().lower()}:{ip_address or 'unknown'}"

        with self._lock:
            if len(self._attempts) >= self._max_entries:
                for k in list(self._attempts.keys())[: self._max_entries // 4]:
                    self._prune(self._attempts[k], cutoff)
                    if not self._attempts[k]:
                        del self._attempts[k]
            self._attempts[user_key].append(now)
            self._attempts[ip_key].append(now)

    def reset(self, username: str, ip_address: Optional[str]) -> None:
        user_key = f"user:{username.strip().lower()}:{ip_address or 'unknown'}"
        with self._lock:
            self._attempts.pop(user_key, None)


login_rate_limiter = LoginRateLimiter()


class RefreshRateLimiter:
    """Sliding-window rate limiter per client IP for token refresh requests."""

    def __init__(self, max_entries: int = 10000):
        self._attempts: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()
        self._max_entries = max_entries

    def check_and_record(self, ip_address: Optional[str]) -> bool:
        """Return True if allowed, False if rate limit exceeded."""
        now = time.monotonic()
        window = max(60, settings.AUTH_LOCKOUT_WINDOW_MINUTES * 60)
        cutoff = now - window
        limit = max(1, settings.AUTH_REFRESH_RATE_LIMIT)
        key = f"refresh:{ip_address or 'unknown'}"

        with self._lock:
            if len(self._attempts) >= self._max_entries:
                for k in list(self._attempts.keys())[: self._max_entries // 4]:
                    dq = self._attempts[k]
                    while dq and dq[0] < cutoff:
                        dq.popleft()
                    if not dq:
                        del self._attempts[k]
            dq = self._attempts[key]
            while dq and dq[0] < cutoff:
                dq.popleft()
            if len(dq) >= limit:
                return False
            dq.append(now)
            return True


refresh_rate_limiter = RefreshRateLimiter()


async def authenticate_user(
    db: AsyncSession, username: str, password: str
) -> Optional[User]:
    """Authenticate a user by username/password and transparently migrate legacy hashes to Argon2id."""
    result = await db.execute(
        select(User)
        .options(selectinload(User.roles).selectinload(UserRole.role))
        .where(User.username == username, User.is_active == True)
    )
    user = result.scalar_one_or_none()
    if not user:
        return None

    is_valid, needs_rehash = verify_password_with_rehash(password, str(user.password_hash))
    if not is_valid:
        return None

    if needs_rehash:
        user.password_hash = hash_password(password)  # type: ignore

    user.last_login = datetime.now(timezone.utc)  # type: ignore
    await db.flush()
    return user


async def create_session(
    db: AsyncSession,
    user: User,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
) -> dict:
    """Create a new session with access and refresh tokens."""
    role_names = [ur.role.role_name for ur in user.roles if ur.role] if user.roles else []

    session_id = str(uuid.uuid4())

    access_token = create_access_token(
        data={"sub": str(user.user_id), "sid": session_id, "roles": role_names}
    )
    refresh_token = create_refresh_token(
        data={"sub": str(user.user_id), "sid": session_id, "session_id": session_id, "roles": role_names}
    )

    session = UserSession(
        session_id=uuid.UUID(session_id),
        user_id=user.user_id,
        refresh_token_hash=hash_token(refresh_token),
        ip_address=ip_address,
        user_agent=(user_agent[:500] if user_agent else None),
        expires_at=datetime.now(timezone.utc)
        + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
    )
    db.add(session)
    await db.flush()

    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
    }


async def refresh_session(db: AsyncSession, refresh_token: str) -> Optional[dict]:
    """Refresh a session and rotate the refresh token."""
    try:
        payload = decode_token(refresh_token)
    except Exception:
        return None

    if payload.get("type") != "refresh":
        return None

    session_id = payload.get("sid") or payload.get("session_id")
    user_id = payload.get("sub")

    if not session_id or not user_id:
        return None

    try:
        session_uuid = uuid.UUID(str(session_id))
        user_uuid = uuid.UUID(str(user_id))
    except (ValueError, TypeError):
        return None

    result = await db.execute(
        select(UserSession).where(
            UserSession.session_id == session_uuid,
            UserSession.user_id == user_uuid,
        )
    )
    session = result.scalar_one_or_none()

    if not session:
        return None

    expires_at = session.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        await db.delete(session)
        await db.flush()
        return None

    if not constant_time_equals(str(session.refresh_token_hash), hash_token(refresh_token)):
        # Token reuse detected - invalidate session
        await db.delete(session)
        await db.flush()
        return None

    user_result = await db.execute(
        select(User)
        .options(selectinload(User.roles).selectinload(UserRole.role))
        .where(User.user_id == user_uuid)
    )
    user = user_result.scalar_one_or_none()
    if not user or not user.is_active:
        await db.delete(session)
        await db.flush()
        return None

    role_names = [ur.role.role_name for ur in user.roles if ur.role] if user.roles else []

    new_access_token = create_access_token(
        data={"sub": str(user.user_id), "sid": session_id, "roles": role_names}
    )
    new_refresh_token = create_refresh_token(
        data={"sub": str(user.user_id), "sid": session_id, "session_id": session_id, "roles": role_names}
    )

    session.refresh_token_hash = hash_token(new_refresh_token)  # type: ignore
    session.expires_at = datetime.now(timezone.utc) + timedelta(  # type: ignore
        days=settings.REFRESH_TOKEN_EXPIRE_DAYS
    )
    await db.flush()

    return {
        "access_token": new_access_token,
        "refresh_token": new_refresh_token,
        "token_type": "bearer",
    }


async def revoke_session(
    db: AsyncSession, user_id: uuid.UUID, session_id: Optional[str] = None
) -> bool:
    """Revoke a specific session or all sessions for a user."""
    if session_id:
        try:
            session_uuid = uuid.UUID(str(session_id))
        except (ValueError, TypeError):
            return False
        result = await db.execute(
            delete(UserSession).where(
                UserSession.session_id == session_uuid,
                UserSession.user_id == user_id,
            )
        )
    else:
        result = await db.execute(
            delete(UserSession).where(UserSession.user_id == user_id)
        )
    await db.flush()
    return (result.rowcount or 0) > 0


async def seed_roles_and_admin(db: AsyncSession):
    """Seed default roles, and optionally bootstrap admin when explicitly enabled."""
    role_names = ["ADMIN", "AUDITOR", "REVIEWER"]
    existing_roles = await db.execute(select(Role))
    existing_role_names = {r.role_name for r in existing_roles.scalars().all()}

    roles_map = {}
    for role_name in role_names:
        if role_name not in existing_role_names:
            role = Role(
                role_name=role_name,
                description=f"{role_name.title()} role for the system",
            )
            db.add(role)
            await db.flush()
            roles_map[role_name] = role
        else:
            result = await db.execute(
                select(Role).where(Role.role_name == role_name)
            )
            roles_map[role_name] = result.scalar_one()

    if settings.SEED_DEFAULT_ADMIN:
        if not settings.DEFAULT_ADMIN_PASSWORD or len(settings.DEFAULT_ADMIN_PASSWORD) < 12:
            logger.warning(
                "SEED_DEFAULT_ADMIN is enabled, but DEFAULT_ADMIN_PASSWORD is missing or shorter than 12 chars; skipping admin creation."
            )
        else:
            admin_result = await db.execute(
                select(User).where(User.username == settings.DEFAULT_ADMIN_USERNAME)
            )
            admin_user = admin_result.scalar_one_or_none()
            if not admin_user:
                admin_user = User(
                    username=settings.DEFAULT_ADMIN_USERNAME,
                    email=settings.DEFAULT_ADMIN_EMAIL,
                    password_hash=hash_password(settings.DEFAULT_ADMIN_PASSWORD),
                    full_name="System Administrator",
                    is_active=True,
                )
                db.add(admin_user)
                await db.flush()

                user_role = UserRole(
                    user_id=admin_user.user_id,  # type: ignore
                    role_id=roles_map["ADMIN"].role_id,  # type: ignore
                )
                db.add(user_role)
                await db.flush()

    await db.commit()
