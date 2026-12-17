import uuid
from datetime import datetime, timezone
from typing import Callable

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import JWTError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.models.user import User, UserRole, UserSession
from app.utils.security import decode_token

security = HTTPBearer()


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Extract and validate the current user and active session from JWT token."""
    token = credentials.credentials
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )

    try:
        payload = decode_token(token)
        user_id_raw = payload.get("sub")
        token_type = payload.get("type")
        session_id_raw = payload.get("sid")

        if not user_id_raw or token_type != "access":
            raise credentials_exception

        user_uuid = uuid.UUID(str(user_id_raw))
        session_uuid = uuid.UUID(str(session_id_raw)) if session_id_raw else None
    except (JWTError, ValueError, TypeError):
        raise credentials_exception

    if session_uuid is not None:
        session_res = await db.execute(
            select(UserSession).where(
                UserSession.session_id == session_uuid,
                UserSession.user_id == user_uuid,
            )
        )
        session = session_res.scalar_one_or_none()
        if not session:
            raise credentials_exception
        expires_at = session.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at < datetime.now(timezone.utc):
            raise credentials_exception

    result = await db.execute(
        select(User)
        .options(selectinload(User.roles).selectinload(UserRole.role))
        .where(User.user_id == user_uuid)
    )
    user = result.scalar_one_or_none()

    if user is None or not user.is_active:
        raise credentials_exception

    return user


def require_roles(*allowed_roles: str) -> Callable:
    """Dependency factory that checks if the user has any of the required roles."""

    async def role_checker(
        current_user: User = Depends(get_current_user),
    ) -> User:
        user_roles = (
            {ur.role.role_name for ur in current_user.roles if ur.role}
            if current_user.roles
            else set()
        )

        if not user_roles.intersection(set(allowed_roles)):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to access this resource",
            )
        return current_user

    return role_checker
