import re
from datetime import datetime
from typing import Optional, List
from uuid import UUID

from pydantic import BaseModel, Field, EmailStr, field_validator

ALLOWED_ROLES = {"ADMIN", "AUDITOR", "REVIEWER"}
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,100}$")


def validate_password_strength(password: str) -> str:
    if len(password) < 8 or len(password) > 128:
        raise ValueError("Password must be between 8 and 128 characters")
    if not re.search(r"[A-Z]", password):
        raise ValueError("Password must contain at least one uppercase letter")
    if not re.search(r"[a-z]", password):
        raise ValueError("Password must contain at least one lowercase letter")
    if not re.search(r"[0-9]", password):
        raise ValueError("Password must contain at least one digit")
    if not re.search(r"[^A-Za-z0-9]", password):
        raise ValueError("Password must contain at least one special character")
    return password


def validate_role_list(roles: List[str]) -> List[str]:
    if not roles:
        raise ValueError("At least one valid role must be assigned")
    normalized = [r.strip().upper() for r in roles]
    invalid = [r for r in normalized if r not in ALLOWED_ROLES]
    if invalid:
        raise ValueError(f"Unsupported roles: {', '.join(invalid)}")
    return list(dict.fromkeys(normalized))


class RoleOut(BaseModel):
    role_id: int
    role_name: str
    description: Optional[str] = None

    model_config = {"from_attributes": True}


class UserCreate(BaseModel):
    username: str = Field(..., min_length=3, max_length=100)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    full_name: Optional[str] = Field(None, max_length=255)
    agency_id: Optional[UUID] = None
    roles: List[str] = Field(default=["AUDITOR"])

    @field_validator("username")
    @classmethod
    def check_username(cls, v: str) -> str:
        if not USERNAME_RE.match(v):
            raise ValueError("Username may only contain letters, digits, '.', '_', and '-'")
        return v

    @field_validator("password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_password_strength(v)

    @field_validator("roles")
    @classmethod
    def check_roles(cls, v: List[str]) -> List[str]:
        return validate_role_list(v)


class UserUpdate(BaseModel):
    email: Optional[EmailStr] = None
    full_name: Optional[str] = Field(None, max_length=255)
    agency_id: Optional[UUID] = None
    is_active: Optional[bool] = None
    roles: Optional[List[str]] = None

    @field_validator("roles")
    @classmethod
    def check_roles(cls, v: Optional[List[str]]) -> Optional[List[str]]:
        if v is None:
            return None
        return validate_role_list(v)


class UserOut(BaseModel):
    user_id: UUID
    username: str
    email: str
    full_name: Optional[str] = None
    agency_id: Optional[UUID] = None
    is_active: bool
    last_login: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    roles: List[str] = []

    model_config = {"from_attributes": True}

    @classmethod
    def from_orm_with_roles(cls, user):
        role_names = [ur.role.role_name for ur in user.roles if ur.role] if user.roles else []
        return cls(
            user_id=user.user_id,
            username=user.username,
            email=user.email,
            full_name=user.full_name,
            agency_id=getattr(user, "agency_id", None),
            is_active=user.is_active,
            last_login=user.last_login,
            created_at=user.created_at,
            updated_at=user.updated_at,
            roles=role_names,
        )


class UserListOut(BaseModel):
    users: List[UserOut]
    total: int


class ProfileUpdate(BaseModel):
    full_name: Optional[str] = Field(None, max_length=255)
    email: Optional[EmailStr] = None
