"""Per-call MCP metadata for EndofSzn's agents.

The run's assistant session rides in each tool call's ``_meta`` as well as in
headers. The local gateway (lcgw) keeps one upstream connection per target and
sends the first caller's headers on it, but it relays each call's ``_meta``, so
commerce reads the session from there when it is present.
"""

from __future__ import annotations

from typing import Any

from kaboo_workflows import get_forwarded_props

ASSISTANT_SESSION_META = "endofszn/assistantSession"


def assistant_session(tool_use: Any) -> dict[str, str] | None:
    token = get_forwarded_props().get("assistantSession")
    return {ASSISTANT_SESSION_META: token} if isinstance(token, str) and token else None
