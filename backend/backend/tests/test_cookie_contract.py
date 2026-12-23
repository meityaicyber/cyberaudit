"""HTTP-level contract for the browser auth endpoints. No live database needed."""
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import Settings
from app.routers import auth


@pytest.fixture
def client(monkeypatch):
    app = FastAPI()
    app.include_router(auth.router)
    db = AsyncMock()
    app.dependency_overrides[auth.get_db] = lambda: db
    app.dependency_overrides[auth.get_current_user] = lambda: SimpleNamespace(user_id=uuid4())
    monkeypatch.setattr(auth.refresh_rate_limiter, "check_and_record", lambda ip: True)
    monkeypatch.setattr(auth.auth_service, "refresh_session", AsyncMock(
        return_value={"access_token": "access", "refresh_token": "rotated"}))
    monkeypatch.setattr(auth.auth_service, "revoke_session", AsyncMock())
    with TestClient(app, base_url="https://testserver") as browser:
        yield browser


def test_secure_cookie_required():
    with pytest.raises(RuntimeError, match="COOKIE_SECURE"):
        Settings(APP_ENV="production", COOKIE_SECURE=False).validate_runtime_security()


def test_refresh_requires_cookie(client):
    assert client.post("/api/auth/refresh", json={"refresh_token": "body"}).status_code == 422
    assert client.post("/api/auth/refresh", json={}).status_code == 401
    auth.auth_service.refresh_session.assert_not_awaited()


@pytest.mark.parametrize("route", ["refresh", "logout"])
@pytest.mark.parametrize("cookie,header", [(None, None), (None, "a"), ("a", None), ("a", "b")])
def test_cookie_requests_require_matching_csrf(client, route, cookie, header):
    client.cookies.set("ca_refresh_token", "session")
    if cookie:
        client.cookies.set("ca_csrf_token", cookie)
    headers = {"X-CSRF-Token": header} if header else {}
    assert client.post("/api/auth/" + route, headers=headers, json={}).status_code == 403
    auth.auth_service.refresh_session.assert_not_awaited()
    auth.auth_service.revoke_session.assert_not_awaited()


def test_cookie_refresh(client):
    client.cookies.set("ca_refresh_token", "session")
    client.cookies.set("ca_csrf_token", "a")
    response = client.post("/api/auth/refresh", json={}, headers={"X-CSRF-Token": "a"})
    assert response.status_code == 200
    assert response.cookies["ca_refresh_token"] == "rotated"
    assert response.cookies["ca_csrf_token"] == response.json()["csrf_token"]
    assert "refresh_token" not in response.json()


def test_logout_with_matching_csrf(client, monkeypatch):
    monkeypatch.setattr(auth.audit_service, "create_audit_log", AsyncMock())
    client.app.dependency_overrides[auth.get_current_user] = lambda: SimpleNamespace(
        user_id=uuid4(), username="test-user")
    client.cookies.set("ca_refresh_token", "session")
    client.cookies.set("ca_csrf_token", "a")
    response = client.post("/api/auth/logout", headers={"X-CSRF-Token": "a"})
    assert response.status_code == 200
    auth.auth_service.revoke_session.assert_awaited_once()
    cleared = response.headers.get_list("set-cookie")
    for name in ("ca_refresh_token", "ca_csrf_token"):
        assert any(line.startswith(name + "=") and "Max-Age=0" in line for line in cleared)
