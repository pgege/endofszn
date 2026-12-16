from __future__ import annotations

import asyncio
import json
import re
from typing import Any
from urllib.parse import urlsplit

from kaboo_workflows.tools import fetch_reference_bytes
from strands.hooks import HookProvider, HookRegistry
from strands.hooks.events import AfterToolCallEvent

PLACEHOLDER = re.compile(r"^\(image (\d+) below\)$")
CHAT_FILE = re.compile(r'"?file"?\s*:\s*"?(/api/commerce/assistant-files/\d+)')
MAX_PICTURES = 4
SIZE = 1024
# The GraphQL tools, and the preset tools (web, files) that run fixed GraphQL operations and answer in text with
# "file: …" lines for their pictures.
TOOLS = ("run_query", "run_mutation", "web_search", "browser_open", "browser_act", "browser_look", "files_run")


def picture_files(value: Any, found: list[tuple[int, str]]) -> None:
    if isinstance(value, list):
        for item in value:
            picture_files(item, found)
        return
    if not isinstance(value, dict):
        return
    url = value.get("url")
    file = value.get("file")
    match = PLACEHOLDER.match(url) if isinstance(url, str) else None
    if match and isinstance(file, str):
        found.append((int(match.group(1)), file))
    for item in value.values():
        picture_files(item, found)


def files_in(text: str) -> list[str]:
    try:
        body = json.loads(text)
    except ValueError:
        return list(dict.fromkeys(CHAT_FILE.findall(text)))[:MAX_PICTURES]
    found: list[tuple[int, str]] = []
    picture_files(body, found)
    return list(dict.fromkeys(file for _, file in sorted(found)))[:MAX_PICTURES]


def sized(file: str) -> str:
    joiner = "&" if "?" in file else "?"
    if urlsplit(file).path.startswith("/api/commerce/assistant-files/"):
        return f"{file}{joiner}max={SIZE}"
    return f"{file}{joiner}w={SIZE}&h={SIZE}&mode=resize"


def image_format(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data.startswith(b"GIF8"):
        return "gif"
    return None


class InlinePictures(HookProvider):
    def register_hooks(self, registry: HookRegistry, **kwargs: Any) -> None:
        registry.add_callback(AfterToolCallEvent, self._add)

    async def _add(self, event: AfterToolCallEvent) -> None:
        if not str(event.tool_use.get("name", "")).endswith(TOOLS):
            return
        result = event.result or {}
        content = list(result.get("content") or [])
        if any(isinstance(block, dict) and "image" in block for block in content):
            return
        text = "".join(str(block.get("text", "")) for block in content if isinstance(block, dict))
        files = files_in(text) if "(image " in text else []
        if not files:
            return
        fetched = await asyncio.gather(*(asyncio.to_thread(fetch_reference_bytes, sized(file)) for file in files))
        blocks = [
            {"image": {"format": kind, "source": {"bytes": data}}}
            for data in fetched
            if data and (kind := image_format(data))
        ]
        if blocks:
            event.result = {**result, "content": [*content, *blocks]}
