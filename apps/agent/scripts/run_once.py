"""Sends one AG-UI run to the agent and prints what streams back.

Usage: ASSISTANT_SESSION=<token> uv run python scripts/run_once.py "find me a black hoodie in M"
"""

import json
import os
import sys
import time
import uuid

import httpx

AGENT_URL = os.environ.get("AGENT_SERVICE_URL", "http://127.0.0.1:8101/invocations")


def main() -> None:
    prompt = " ".join(sys.argv[1:]) or "What tees do you have?"
    session = os.environ["ASSISTANT_SESSION"]
    body = {
        "threadId": str(uuid.uuid4()),
        "runId": str(uuid.uuid4()),
        "messages": [{"id": str(uuid.uuid4()), "role": "user", "content": prompt}],
        "tools": [],
        "context": [],
        "state": {},
        "forwardedProps": {"runToken": session, "assistantSession": session},
    }
    started = time.perf_counter()
    first_token = None
    text = []
    tools = []
    with httpx.stream("POST", AGENT_URL, json=body, headers={"accept": "text/event-stream"}, timeout=300) as response:
        response.raise_for_status()
        for line in response.iter_lines():
            if not line.startswith("data: "):
                continue
            event = json.loads(line[6:])
            kind = event.get("type")
            if kind == "TEXT_MESSAGE_CONTENT":
                first_token = first_token or time.perf_counter()
                text.append(event.get("delta", ""))
            elif kind == "TOOL_CALL_START":
                tools.append(event.get("toolCallName"))
            elif kind == "RUN_ERROR":
                print("RUN_ERROR:", event.get("message"))
    total = time.perf_counter() - started
    print("tools called:", tools)
    print("first token after: %.1fs, total: %.1fs" % ((first_token or time.perf_counter()) - started, total))
    print("reply:", "".join(text).strip())


main()
