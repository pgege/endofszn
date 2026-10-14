import json

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from auth import verify_run_token


def _request(body: dict) -> Request:
    payload = json.dumps(body).encode()

    async def receive():
        return {"type": "http.request", "body": payload, "more_body": False}

    return Request({"type": "http", "method": "POST", "path": "/invocations", "headers": []}, receive)


async def test_binds_an_opaque_session_locally(monkeypatch):
    monkeypatch.delenv("OIDC_JWKS_URI", raising=False)
    principal = await verify_run_token(_request({"forwardedProps": {"runToken": "vendure-session"}}))
    assert principal is not None
    assert principal.token == "vendure-session"


async def test_refuses_a_run_without_a_token_when_required(monkeypatch):
    monkeypatch.setenv("AGENT_TOKEN_REQUIRED", "true")
    with pytest.raises(HTTPException) as error:
        await verify_run_token(_request({"forwardedProps": {}}))
    assert error.value.status_code == 401


async def test_allows_a_tokenless_run_when_not_required(monkeypatch):
    monkeypatch.delenv("AGENT_TOKEN_REQUIRED", raising=False)
    assert await verify_run_token(_request({"forwardedProps": {}})) is None
