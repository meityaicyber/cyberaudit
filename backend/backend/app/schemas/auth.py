from pydantic import BaseModel, Field
from typing import Optional, List


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=100)
    password: str = Field(..., min_length=1)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    csrf_token: Optional[str] = None
    expires_in: int = 1800


class RefreshRequest(BaseModel, extra="forbid"):
    """Browser clients may send an empty object. Credentials belong in cookies."""


class TokenData(BaseModel):
    sub: Optional[str] = None
    roles: List[str] = []
    type: Optional[str] = None
    session_id: Optional[str] = None
