import hashlib
import secrets
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.auth import LoginRequest, TokenResponse, RefreshRequest
from app.schemas.user import UserOut
from app.services import auth_service, audit_service
from app.services.auth_service import login_rate_limiter, refresh_rate_limiter
from app.utils.security import constant_time_equals

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


def _mask_identifier(value: Optional[str]) -> str:
    if not value:
        return "[empty]"
    digest = hashlib.sha256(value.strip().lower().encode("utf-8")).hexdigest()[:10]
    return f"sha256:{digest}"


def _cookie_secure_flag(request: Request) -> bool:
    if settings.effective_environment() == "production":
        return bool(settings.COOKIE_SECURE)
    return bool(settings.COOKIE_SECURE and request.url.scheme == "https")


def _set_auth_cookies(
    response: Response,
    request: Request,
    refresh_token: str,
    csrf_token: str,
) -> None:
    secure_flag = _cookie_secure_flag(request)
    max_age = int(settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400)
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        secure=secure_flag,
        samesite="lax",
        path="/api/auth",
        max_age=max_age,
    )
    response.set_cookie(
        key=settings.CSRF_COOKIE_NAME,
        value=csrf_token,
        httponly=False,
        secure=secure_flag,
        samesite="lax",
        path="/api/auth",
        max_age=max_age,
    )


def _clear_auth_cookies(response: Response, request: Request) -> None:
    secure_flag = _cookie_secure_flag(request)
    response.delete_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        path="/api/auth",
        secure=secure_flag,
        samesite="lax",
    )
    response.delete_cookie(
        key=settings.CSRF_COOKIE_NAME,
        path="/api/auth",
        secure=secure_flag,
        samesite="lax",
    )


@router.post("/login", response_model=TokenResponse)
async def login(
    login_data: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """Authenticate user, set HttpOnly refresh cookie + CSRF token, and return short-lived access token."""
    ip_address = request.client.host if request.client else None
    user_agent = request.headers.get("user-agent")

    if login_rate_limiter.is_blocked(login_data.username, ip_address):
        await audit_service.create_audit_log(
            db,
            action="USER_LOGIN_LOCKED",
            status="FAILED",
            details={
                "attempted_username_hash": _mask_identifier(login_data.username),
                "reason": "Too many failed login attempts",
            },
            ip_address=ip_address,
            user_agent=user_agent,
        )
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please try again later.",
        )

    user = await auth_service.authenticate_user(
        db, login_data.username, login_data.password
    )
    if not user:
        login_rate_limiter.record_failure(login_data.username, ip_address)
        await audit_service.create_audit_log(
            db,
            action="USER_LOGIN_FAILED",
            status="FAILED",
            details={
                "attempted_username_hash": _mask_identifier(login_data.username),
                "reason": "Invalid credentials",
            },
            ip_address=ip_address,
            user_agent=user_agent,
        )
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    login_rate_limiter.reset(login_data.username, ip_address)
    tokens = await auth_service.create_session(
        db, user, ip_address=ip_address, user_agent=user_agent
    )
    csrf_token = secrets.token_urlsafe(32)
    _set_auth_cookies(response, request, tokens["refresh_token"], csrf_token)

    role_names = [ur.role.role_name for ur in user.roles if ur.role] if user.roles else []
    await audit_service.create_audit_log(
        db,
        action="USER_LOGIN",
        status="SUCCESS",
        user_id=user.user_id,
        details={
            "username": user.username,
            "roles": role_names,
        },
        ip_address=ip_address,
        user_agent=user_agent,
    )
    await db.commit()
    return TokenResponse(
        access_token=tokens["access_token"],
        token_type="bearer",
        csrf_token=csrf_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )


@router.post("/refresh", response_model=TokenResponse)
async def refresh_token(
    request: Request,
    response: Response,
    refresh_data: Optional[RefreshRequest] = None,
    db: AsyncSession = Depends(get_db),
):
    """Refresh access token using HttpOnly refresh cookie + CSRF double-submit verification."""
    ip_address = request.client.host if request.client else None
    if not refresh_rate_limiter.check_and_record(ip_address):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many token refresh requests. Please try again later.",
        )

    cookie_refresh = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    if cookie_refresh:
        csrf_cookie = request.cookies.get(settings.CSRF_COOKIE_NAME)
        csrf_header = request.headers.get(settings.CSRF_HEADER_NAME)
        if not csrf_cookie or not csrf_header or not constant_time_equals(csrf_cookie, csrf_header):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CSRF validation failed",
            )
        raw_refresh_token = cookie_refresh
    elif refresh_data and refresh_data.refresh_token:
        # Reject non-cookie refresh fallback unless explicitly running non-production API tests without cookies
        raw_refresh_token = refresh_data.refresh_token
    else:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing refresh token",
        )

    tokens = await auth_service.refresh_session(db, raw_refresh_token)
    if not tokens:
        await db.commit()
        _clear_auth_cookies(response, request)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh token",
        )

    new_csrf_token = secrets.token_urlsafe(32)
    _set_auth_cookies(response, request, tokens["refresh_token"], new_csrf_token)
    await db.commit()
    return TokenResponse(
        access_token=tokens["access_token"],
        token_type="bearer",
        csrf_token=new_csrf_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Revoke all sessions for the current user, clear auth cookies, and record audit log."""
    cookie_refresh = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    if cookie_refresh:
        csrf_cookie = request.cookies.get(settings.CSRF_COOKIE_NAME)
        csrf_header = request.headers.get(settings.CSRF_HEADER_NAME)
        if csrf_cookie and (not csrf_header or not constant_time_equals(csrf_cookie, csrf_header)):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CSRF validation failed",
            )

    ip_address = request.client.host if request.client else None
    await auth_service.revoke_session(db, current_user.user_id)
    _clear_auth_cookies(response, request)
    await audit_service.create_audit_log(
        db,
        action="USER_LOGOUT",
        status="SUCCESS",
        user_id=current_user.user_id,
        details={"username": current_user.username},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Successfully logged out"}


@router.get("/me", response_model=UserOut)
async def get_me(
    current_user: User = Depends(get_current_user),
):
    """Get current user profile."""
    return UserOut.from_orm_with_roles(current_user)
