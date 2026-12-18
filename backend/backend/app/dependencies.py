import uuid
from datetime import datetime, timezone
from typing import Callable

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jwt import InvalidTokenError as JWTError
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

        if not user_id_raw or token_type != "access" or not session_id_raw:
            raise credentials_exception

        user_uuid = uuid.UUID(str(user_id_raw))
        session_uuid = uuid.UUID(str(session_id_raw))
    except (JWTError, ValueError, TypeError):
        raise credentials_exception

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


def is_admin(user: User) -> bool:
    """Return True if the user holds the ADMIN role."""
    if not user or not getattr(user, "roles", None):
        return False
    return any(ur.role and ur.role.role_name == "ADMIN" for ur in user.roles)


def can_access_report(report, user: User) -> bool:
    """Enforce agency/ownership access control for reports."""
    if is_admin(user):
        return True
    if report is None:
        return False
    if report.uploaded_by == user.user_id:
        return True
    user_agency_id = getattr(user, "agency_id", None)
    if user_agency_id is not None and report.agency_id == user_agency_id:
        return True
    return False


def ensure_report_access(report, user: User, detail: str = "Not authorized to access this report") -> None:
    """Raise 403 Forbidden if user cannot access the report."""
    if not can_access_report(report, user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=detail,
        )


def resolve_scoped_agency_and_owner(
    current_user: User,
    requested_agency_id: uuid.UUID | None = None,
) -> tuple[uuid.UUID | None, uuid.UUID | None]:
    """
    Resolve effective (agency_id, owner_user_id) filters for analytics/ML queries.
    - ADMIN: sees global data, optionally filtered by requested_agency_id.
    - Non-ADMIN with assigned agency_id: locked to current_user.agency_id; rejects cross-agency queries with 403.
    - Non-ADMIN with agency_id=None: locked to reports uploaded by current_user.user_id; rejects agency_id filter with 403.
    """
    if is_admin(current_user):
        return requested_agency_id, None

    user_agency_id = getattr(current_user, "agency_id", None)
    if requested_agency_id is not None:
        if user_agency_id is None or requested_agency_id != user_agency_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to access analytics for the requested agency",
            )
        return user_agency_id, None

    if user_agency_id is not None:
        return user_agency_id, None

    return None, current_user.user_id
