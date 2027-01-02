"""EndofSzn agents: kaboo-workflows on Amazon Bedrock, served over AG-UI SSE.

Locally the shopper agent listens on AGENT_PORT (8101) and the merchant agent
on 8102. On AgentCore Runtime, PORT is 8080 and the image is linux/arm64; the
runtime calls POST /invocations and polls GET /ping. --config picks the agent.
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import time
import urllib.request
import uuid
from pathlib import Path
from urllib.parse import urlsplit

import strands.models.bedrock as bedrock_models
import uvicorn
from ag_ui.core import (
    RunFinishedEvent,
    TextMessageContentEvent,
    TextMessageEndEvent,
    TextMessageStartEvent,
)
from ag_ui.encoder import EventEncoder

from auth import verify_run_token
from kaboo_workflows.adapters import create_agui_app

CONFIG = Path(__file__).parent / os.environ.get("AGENT_CONFIG", "config.yaml")

bedrock_models.DEFAULT_READ_TIMEOUT = int(os.environ.get("BEDROCK_READ_TIMEOUT", "300"))

# AgentCore closes the socket at 100 MiB of response without an error, so the
# client sees a run with no terminal event. Ending the response just before
# that turns it into an answer that says why it stopped.
_AGENTCORE_RESPONSE_CAP = 104_857_600
_RESPONSE_BUDGET = int(os.environ.get("AGENT_RESPONSE_BUDGET", _AGENTCORE_RESPONSE_CAP - 10 * 1024 * 1024))
_STOPPED_MESSAGE = (
    "I had to stop here: this answer reached the maximum size a single response can carry. "
    "Ask me to continue and I will pick up from this point."
)


class _RunCounter:
    """AgentCore treats a session as idle from /ping, not from the open request.
    Answering HealthyBusy while an invocation is open keeps a long run alive."""

    def __init__(self) -> None:
        self.active = 0

    @property
    def status(self) -> str:
        return "HealthyBusy" if self.active else "Healthy"


class _BudgetedSend:
    """Forwards whole SSE frames and closes the stream cleanly once the budget is spent."""

    def __init__(self, send, body: bytes) -> None:
        self._send = send
        self._body = body
        self._pending = b""
        self._sent = 0
        self._closed = False

    async def __call__(self, message) -> None:
        if self._closed:
            return
        if message["type"] != "http.response.body":
            await self._send(message)
            return
        self._pending += message.get("body", b"")
        more = message.get("more_body", False)
        cut = self._pending.rfind(b"\n\n")
        if cut == -1:
            if not more:
                await self._flush(self._pending, more_body=False)
            return
        whole, self._pending = self._pending[: cut + 2], self._pending[cut + 2 :]
        await self._flush(whole, more_body=True)
        if self._sent >= _RESPONSE_BUDGET:
            await self._stop()
        elif not more:
            await self._flush(self._pending, more_body=False)

    async def _flush(self, body: bytes, *, more_body: bool) -> None:
        self._sent += len(body)
        if not more_body:
            self._closed = True
        await self._send({"type": "http.response.body", "body": body, "more_body": more_body})

    async def _stop(self) -> None:
        print(f"response budget reached at {self._sent} bytes; ending the run", flush=True)
        try:
            request = json.loads(self._body)
        except ValueError:
            request = {}
        encoder = EventEncoder()
        message_id = str(uuid.uuid4())
        events = [
            TextMessageStartEvent(message_id=message_id, role="assistant"),
            TextMessageContentEvent(message_id=message_id, delta=_STOPPED_MESSAGE),
            TextMessageEndEvent(message_id=message_id),
            RunFinishedEvent(thread_id=str(request.get("threadId") or ""), run_id=str(request.get("runId") or "")),
        ]
        await self._flush("".join(encoder.encode(event) for event in events).encode(), more_body=False)


# TEMPORARY (conversation-memory spikes S1-S3, 2027-01-02): answers requests carrying `kabooSpike`
# to test AgentCore's behaviour; remove with the spike results. Reached only by callers allowed to
# invoke the runtime (IAM) or, locally, on localhost.
_SPIKE_DISCONNECTS: list[dict] = []


async def _spike(spec: dict, runs: _RunCounter, receive, send) -> None:
    import asyncio
    import base64
    import hashlib

    op = spec.get("op")
    started = time.monotonic()

    async def start(content_type: str = "text/event-stream") -> None:
        await send({"type": "http.response.start", "status": 200, "headers": [(b"content-type", content_type.encode())]})

    if op in ("pid", "disconnects"):
        body = {"pid": os.getpid(), "host": socket.gethostname(), "active": runs.active}
        if op == "disconnects":
            body["disconnects"] = _SPIKE_DISCONNECTS
        await start("application/json")
        await send({"type": "http.response.body", "body": json.dumps(body).encode(), "more_body": False})
        return
    if op == "stream":
        seconds = int(spec.get("seconds", 60))
        tag = str(spec.get("tag", ""))
        gone = asyncio.Event()

        async def watch() -> None:
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    gone.set()
                    return

        watcher = asyncio.create_task(watch())
        await start()
        try:
            for tick in range(seconds):
                if gone.is_set():
                    break
                line = json.dumps({"pid": os.getpid(), "tick": tick, "tag": tag})
                await send({"type": "http.response.body", "body": f"data: {line}\n\n".encode(), "more_body": True})
                try:
                    await asyncio.wait_for(gone.wait(), timeout=1)
                except TimeoutError:
                    pass
        finally:
            watcher.cancel()
            noticed = gone.is_set()
            _SPIKE_DISCONNECTS.append({"tag": tag, "noticed_disconnect": noticed, "after_seconds": round(time.monotonic() - started, 1)})
            print(f"spike stream {tag}: disconnect noticed={noticed} after {time.monotonic() - started:.1f}s", flush=True)
        if not gone.is_set():
            await send({"type": "http.response.body", "body": b"data: {\"done\": true}\n\n", "more_body": False})
        return
    if op == "big":
        payload = base64.b64encode(os.urandom(int(float(spec.get("mb", 1)) * 1024 * 1024 * 3 // 4))).decode()
        digest = hashlib.sha256(payload.encode()).hexdigest()
        await start()
        await send({"type": "http.response.body", "body": f"data: {json.dumps({'sha256': digest, 'length': len(payload)})}\n\n".encode(), "more_body": True})
        await send({"type": "http.response.body", "body": f"data: {payload}\n\n".encode(), "more_body": True})
        await send({"type": "http.response.body", "body": b"data: {\"done\": true}\n\n", "more_body": False})
        return
    await start("application/json")
    await send({"type": "http.response.body", "body": b'{"error": "unknown spike"}', "more_body": False})


class _Invocations:
    """Counts open invocations for /ping and puts the response budget on each.

    Pure ASGI on purpose: Starlette's BaseHTTPMiddleware breaks the downstream
    SSE stream once the body has been read here.
    """

    def __init__(self, app, runs: _RunCounter) -> None:
        self.app = app
        self.runs = runs

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"] != "/invocations" or scope["method"] != "POST":
            await self.app(scope, receive, send)
            return
        self.runs.active += 1
        try:
            chunks = []
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                chunks.append(message.get("body", b""))
                if not message.get("more_body", False):
                    break
            body = b"".join(chunks)
            if b'"kabooSpike"' in body[:200]:
                spec = json.loads(body).get("kabooSpike")
                if isinstance(spec, dict):
                    await _spike(spec, self.runs, receive, send)
                    return
            replayed = False

            async def replay():
                nonlocal replayed
                if not replayed:
                    replayed = True
                    return {"type": "http.request", "body": body, "more_body": False}
                return await receive()

            await self.app(scope, replay, _BudgetedSend(send, body))
        finally:
            self.runs.active = max(0, self.runs.active - 1)


def create_app(config: Path = CONFIG):
    runs = _RunCounter()
    app = create_agui_app(
        config,
        auth=verify_run_token,
        ping_path=None,
        # Each run builds its own agents and MCP client sessions, closed when its stream ends. The
        # clients relay the run's token, which only exists per run: a client opened at boot has no
        # caller, so AgentCore Gateway refuses it and the process exits before serving. No submitted
        # workflow ever reaches here: the api removes workflow_config from forwardedProps.
        session_config_key="workflow_config",
    )

    @app.get("/ping")
    def ping():
        return {"status": runs.status}

    @app.get("/health")
    def health():
        return {"status": "ok"}

    app.add_middleware(_Invocations, runs=runs)
    return app


def wait_for_gateway(timeout: float = 120.0) -> None:
    url = urlsplit(os.environ.get("GATEWAY_URL", "http://localhost:8091/mcp"))
    port = url.port or (443 if url.scheme == "https" else 80)
    deadline = time.monotonic() + timeout
    while True:
        try:
            with socket.create_connection((url.hostname or "localhost", port), timeout=2):
                return
        except OSError:
            if time.monotonic() >= deadline:
                return
            time.sleep(0.5)


def load_prompt_part(url_name: str, env_name: str, timeout: float = 120.0) -> None:
    """Put the text at the URL in url_name in env_name, which the config's prompt includes."""
    url = os.environ.get(url_name)
    if not url or os.environ.get(env_name):
        return
    deadline = time.monotonic() + timeout
    while True:
        try:
            with urllib.request.urlopen(url, timeout=5) as response:
                os.environ[env_name] = response.read().decode("utf-8")
                return
        except OSError as error:
            if time.monotonic() >= deadline:
                raise SystemExit(f"could not load {env_name} from {url}: {error}") from error
            time.sleep(1)


def main() -> None:
    parser = argparse.ArgumentParser(prog="serve", description="EndofSzn agent")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8101")))
    parser.add_argument("--config", type=Path, default=CONFIG)
    args = parser.parse_args()
    load_prompt_part("ASSISTANT_GUIDE_URL", "ASSISTANT_GUIDE")
    load_prompt_part("SKILLS_CATALOG_URL", "SKILLS_CATALOG")
    wait_for_gateway()
    uvicorn.run(create_app(args.config), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
