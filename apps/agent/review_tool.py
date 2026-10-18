from __future__ import annotations

import json
import os
import uuid
import urllib.error
import urllib.request

from kaboo_workflows import get_forwarded_props
from strands import tool

UI_EXPERT_URL = os.environ.get("UI_EXPERT_URL", "http://localhost:8103/invocations")
UI_EXPERT_RUNTIME_ARN = os.environ.get("UI_EXPERT_RUNTIME_ARN")


def _lines(body: dict, headers: dict[str, str]):
    if UI_EXPERT_RUNTIME_ARN:
        import boto3

        client = boto3.client("bedrock-agentcore", region_name=os.environ.get("BEDROCK_REGION"))
        response = client.invoke_agent_runtime(
            agentRuntimeArn=UI_EXPERT_RUNTIME_ARN,
            runtimeSessionId=headers["x-amzn-bedrock-agentcore-runtime-session-id"],
            payload=json.dumps(body).encode(),
            contentType="application/json",
            accept="text/event-stream",
        )
        yield from response["response"].iter_lines()
        return
    request = urllib.request.Request(UI_EXPERT_URL, data=json.dumps(body).encode(), headers=headers, method="POST")
    with urllib.request.urlopen(request, timeout=300) as response:
        yield from response


def _run(design: str, path: str, version: int, focus: str) -> str:
    props = get_forwarded_props()
    forwarded = {key: props[key] for key in ("assistantSession", "runToken") if props.get(key)}
    target = f"version {version}" if version else "the draft"
    message = f"Review the page {path or '/'} of the studio design {design} ({target}, store {props.get('store') or 'from your session'})." + (
        f"\nFocus on: {focus}" if focus else ""
    )
    body = {
        "threadId": f"review-{uuid.uuid4()}",
        "runId": str(uuid.uuid4()),
        "state": {},
        "messages": [{"id": str(uuid.uuid4()), "role": "user", "content": message}],
        "tools": [],
        "context": [],
        "forwardedProps": forwarded,
    }
    headers = {
        "content-type": "application/json",
        "accept": "text/event-stream",
        "x-amzn-bedrock-agentcore-runtime-session-id": f"review-{uuid.uuid4()}-{uuid.uuid4()}",
    }
    messages: dict[str, list[str]] = {}
    last = ""
    for raw in _lines(body, headers):
        line = (raw.decode("utf-8") if isinstance(raw, bytes) else raw).strip()
        if not line.startswith("data:"):
            continue
        event = json.loads(line[5:])
        kind = event.get("type")
        if kind == "TEXT_MESSAGE_START":
            last = event.get("messageId", last)
            messages.setdefault(last, [])
        elif kind == "TEXT_MESSAGE_CONTENT":
            last = event.get("messageId", last)
            messages.setdefault(last, []).append(event.get("delta", ""))
        elif kind == "RUN_ERROR":
            raise RuntimeError(event.get("message") or "the review stopped")
    return "".join(messages.get(last, [])).strip()


@tool
def review_storefront(design: str, path: str = "/", version: int = 0, focus: str = "") -> dict:
    """Ask EndofSzn's UI expert to review a page of a studio design, and get its findings.

    The expert runs the fixed checks on the design's preview (accessibility, speed, broken links), looks at it on a
    phone and a desktop, reads which file each part comes from, and applies the storefront rulebook. It never changes
    anything. Use it after building or changing a design, at most three times in a session. Show the person its
    findings and apply only the ones they accept.

    Args:
        design: The studio design's id. For what shoppers see now, use the live deployment's design and version
            from studioRouting.
        path: The page, such as / or /products/<slug>.
        version: A version to review instead of the draft; 0 for the draft.
        focus: Optional: what to look at most, such as "the hero on phones".
    """
    try:
        answer = _run(design, path, version, focus)
    except (urllib.error.URLError, RuntimeError, TimeoutError) as error:
        return {"status": "error", "content": [{"text": f"The UI expert couldn't review the page: {error}"}]}
    start, end = answer.find("{"), answer.rfind("}")
    try:
        findings = json.loads(answer[start : end + 1]) if start >= 0 else None
    except json.JSONDecodeError:
        findings = None
    if not isinstance(findings, dict):
        return {"status": "success", "content": [{"text": answer or "The UI expert had nothing to report."}]}
    return {"status": "success", "content": [{"json": findings}]}
