"""Per-call MCP metadata for EndofSzn's agents.

The run's assistant session rides in each tool call's ``_meta`` as well as in
headers. The local gateway (lcgw) keeps one upstream connection per target and
sends the first caller's headers on it, but it relays each call's ``_meta``, so
commerce reads the session from there when it is present.
"""

from __future__ import annotations

from typing import Any

from kaboo_workflows import get_forwarded_props, get_run_id, get_turn_id

ASSISTANT_SESSION_META = "endofszn/assistantSession"
RUN_META = "endofszn/runId"
TURN_META = "endofszn/turnId"
VARIATION_META = "endofszn/variation"


def assistant_session(tool_use: Any) -> dict[str, str] | None:
    meta: dict[str, str] = {}
    props = get_forwarded_props()
    token = props.get("assistantSession")
    if isinstance(token, str) and token:
        meta[ASSISTANT_SESSION_META] = token
    variation = props.get("variation")
    if isinstance(variation, str) and variation:
        meta[VARIATION_META] = variation
    for key, value in ((RUN_META, get_run_id()), (TURN_META, get_turn_id())):
        if value:
            meta[key] = value
    return meta or None
