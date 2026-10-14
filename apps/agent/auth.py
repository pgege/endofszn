"""Inbound auth for the AG-UI endpoint.

The api stamps every run's token into forwardedProps.runToken. Locally that is
the shopper's Vendure session; on AWS it is the Cognito machine token the
managed gateway authenticates. Either way it becomes the run's Principal, which
`auth: relay` forwards to the gateway.

With OIDC_JWKS_URI set (AWS), the token must be a JWT signed by that issuer.
Without it (local development, where the token is an opaque Vendure session),
a present token is bound unverified and the commerce service verifies it on
every tool call. AGENT_TOKEN_REQUIRED=true refuses runs that carry no token.
"""

from __future__ import annotations

import logging
import os
from typing import Any

import jwt
from fastapi import HTTPException, Request

from kaboo_workflows import Principal

logger = logging.getLogger(__name__)

_jwks_client: jwt.PyJWKClient | None = None


def _jwks(url: str) -> jwt.PyJWKClient:
    global _jwks_client
    if _jwks_client is None or _jwks_client.uri != url:
        _jwks_client = jwt.PyJWKClient(url, cache_keys=True)
    return _jwks_client


def _claims(token: str) -> dict[str, Any]:
    jwks_url = os.environ.get("OIDC_JWKS_URI")
    if not jwks_url:
        return {}
    try:
        key = _jwks(jwks_url).get_signing_key_from_jwt(token)
        # Cognito machine tokens carry no aud claim, so audience is not checked here.
        return jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            issuer=os.environ.get("OIDC_ISSUER") or None,
            options={"verify_aud": False},
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=401, detail=f"Invalid run token: {exc}") from exc


async def verify_run_token(request: Request) -> Principal | None:
    """AuthVerifier for create_agui_app: forwardedProps.runToken -> Principal."""
    try:
        body = await request.json()
    except Exception:
        return None
    forwarded = body.get("forwardedProps") if isinstance(body, dict) else None
    token = forwarded.get("runToken") if isinstance(forwarded, dict) else None
    if not token:
        if os.environ.get("AGENT_TOKEN_REQUIRED", "").lower() in ("1", "true"):
            raise HTTPException(status_code=401, detail="Missing forwardedProps.runToken")
        return None
    return Principal(token=token, claims=_claims(token))
