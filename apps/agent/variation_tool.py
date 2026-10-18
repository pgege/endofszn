from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
import uuid

from kaboo_workflows import get_forwarded_props
from strands import tool

BUILDER_URL = os.environ.get("BUILDER_URL", "http://localhost:8104/invocations")
BUILDER_RUNTIME_ARN = os.environ.get("BUILDER_RUNTIME_ARN")
BUILDER_RUNTIME_NAME = os.environ.get("BUILDER_RUNTIME_NAME")
NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,31}$")
_runtime_arn: str | None = BUILDER_RUNTIME_ARN


def _builder_arn() -> str | None:
    global _runtime_arn
    if _runtime_arn or not BUILDER_RUNTIME_NAME:
        return _runtime_arn
    import boto3

    control = boto3.client("bedrock-agentcore-control", region_name=os.environ.get("BEDROCK_REGION"))
    for page in control.get_paginator("list_agent_runtimes").paginate():
        for runtime in page.get("agentRuntimes", []):
            if runtime.get("agentRuntimeName") == BUILDER_RUNTIME_NAME:
                _runtime_arn = runtime["agentRuntimeArn"]
                return _runtime_arn
    raise RuntimeError(f"There is no {BUILDER_RUNTIME_NAME} runtime to run variations on")


def _lines(body: dict, headers: dict[str, str]):
    arn = _builder_arn()
    if arn:
        import boto3

        client = boto3.client("bedrock-agentcore", region_name=os.environ.get("BEDROCK_REGION"))
        response = client.invoke_agent_runtime(
            agentRuntimeArn=arn,
            runtimeSessionId=headers["x-amzn-bedrock-agentcore-runtime-session-id"],
            payload=json.dumps(body).encode(),
            contentType="application/json",
            accept="text/event-stream",
        )
        yield from response["response"].iter_lines()
        return
    request = urllib.request.Request(BUILDER_URL, data=json.dumps(body).encode(), headers=headers, method="POST")
    with urllib.request.urlopen(request, timeout=1800) as response:
        yield from response


def _run(name: str, brief: str) -> str:
    props = get_forwarded_props()
    forwarded = {key: props[key] for key in ("assistantSession", "runToken", "store", "design") if props.get(key)}
    forwarded["variation"] = name
    forwarded["helper"] = True
    message = (
        f"You are building the {name} variation of this design, next to the others. Work only on it: it is a copy of the draft "
        f"with its own workspace and preview. The brief:\n{brief}\n\n"
        "Make it complete and polished, check it in the preview, then answer with two sentences on what makes this direction different."
    )
    body = {
        "threadId": f"variation-{name}-{uuid.uuid4()}",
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
        "x-amzn-bedrock-agentcore-runtime-session-id": f"variation-{uuid.uuid4()}-{uuid.uuid4()}",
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
            raise RuntimeError(event.get("message") or "the variation stopped")
    return "".join(messages.get(last, [])).strip()


@tool
def try_variation(name: str, brief: str) -> dict:
    """Build one variation of the design in parallel with others, as a helper builder working on its own copy.

    Make the variation first with the terminal (`studio variation new <name>`), then call this once per variation in the same
    turn so they build at the same time; at most three. Each helper gets the brief, works only on its variation and answers
    with what makes it different. Afterwards the person compares them in the studio; `studio variation use <name>` makes
    the design match the one they pick, and `studio variation drop <name>` removes the rest.

    Args:
        name: The variation's name, in lowercase with dashes, as given to `studio variation new`.
        brief: The direction for this variation: mood, type, colour, imagery and layout, in a few sentences.
    """
    if not NAME.match(name):
        return {"status": "error", "content": [{"text": "Name variations in lowercase with dashes, such as bold-editorial."}]}
    if get_forwarded_props().get("helper"):
        return {"status": "error", "content": [{"text": "A helper builds one variation; it can't start more."}]}
    try:
        answer = _run(name, brief)
    except (urllib.error.URLError, RuntimeError, TimeoutError) as error:
        return {"status": "error", "content": [{"text": f"The {name} variation couldn't be built: {error}"}]}
    return {"status": "success", "content": [{"text": answer or f"The {name} variation is ready."}]}
