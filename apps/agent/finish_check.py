from __future__ import annotations

import json
import re
import uuid
from dataclasses import dataclass, field
from typing import Any

from kaboo_workflows import get_run_id, get_turn_id
from strands.hooks import HookProvider, HookRegistry
from strands.hooks.events import AfterInvocationEvent, AfterToolCallEvent

from mcp_meta import assistant_session

EDITS = re.compile(r"\b(runStudioCommand|saveStudioDesignFiles|restoreStudioDesignVersion)\b")
INLINE_DESIGN = re.compile(r'design:\s*"([0-9a-f-]{36})"')
DESIGN = re.compile(r"^[0-9a-f-]{36}$")
HEALTH = "query($design: String!) { studioDesignHealth(design: $design) { ok problems } }"


@dataclass
class Turn:
    designs: set[str] = field(default_factory=set)
    sent_back: int = 0


def _design_of(params: dict[str, Any]) -> str | None:
    variables = params.get("variables")
    if isinstance(variables, str):
        try:
            variables = json.loads(variables)
        except ValueError:
            variables = None
    design = variables.get("design") if isinstance(variables, dict) else None
    if isinstance(design, str) and DESIGN.match(design):
        return design
    found = INLINE_DESIGN.search(str(params.get("document", "")))
    return found.group(1) if found else None


class FinishCheck(HookProvider):
    def __init__(self, attempts: int = 2) -> None:
        self.attempts = attempts
        self.turns: dict[str, Turn] = {}

    def register_hooks(self, registry: HookRegistry, **kwargs: Any) -> None:
        registry.add_callback(AfterToolCallEvent, self._seen)
        registry.add_callback(AfterInvocationEvent, self._finish)

    @staticmethod
    def _key() -> str:
        return get_turn_id() or get_run_id() or "turn"

    def _seen(self, event: AfterToolCallEvent) -> None:
        if not str(event.tool_use.get("name", "")).endswith("run_mutation"):
            return
        params = event.tool_use.get("input") or {}
        if not isinstance(params, dict) or not EDITS.search(str(params.get("document", ""))):
            return
        if (event.result or {}).get("status") != "success":
            return
        design = _design_of(params)
        if design:
            if len(self.turns) > 500:
                self.turns.pop(next(iter(self.turns)))
            self.turns.setdefault(self._key(), Turn()).designs.add(design)

    async def _finish(self, event: AfterInvocationEvent) -> None:
        key = self._key()
        turn = self.turns.get(key)
        if turn is None:
            return
        if event.result is None or event.result.stop_reason == "interrupt":
            return
        if turn.sent_back >= self.attempts:
            self.turns.pop(key, None)
            return
        left: dict[str, list[str]] = {}
        for design in sorted(turn.designs):
            problems = await self._problems(event.agent, design)
            if problems:
                left[design] = problems
        if not left:
            self.turns.pop(key, None)
            return
        turn.sent_back += 1
        listed = "\n\n".join(f"Design {design}:\n" + "\n".join(f"- {problem}" for problem in problems[:10]) for design, problems in left.items())
        event.resume = (
            "Finish check before you end the turn: the studio still finds these problems.\n\n"
            f"{listed}\n\n"
            "Fix them and look at the preview again. If one can't be fixed, end by telling the person plainly what's left and why."
        )

    @staticmethod
    async def _problems(agent: Any, design: str) -> list[str]:
        tool = next(
            (candidate for name, candidate in agent.tool_registry.registry.items() if name.endswith("run_query") and hasattr(candidate, "mcp_client")),
            None,
        )
        if tool is None:
            return []
        try:
            result = await tool.mcp_client.call_tool_async(
                f"finish-check-{uuid.uuid4().hex}",
                tool.mcp_tool.name,
                {"document": HEALTH, "variables": {"design": design}},
                meta=assistant_session(None),
            )
        except Exception:
            return []
        text = "".join(block.get("text", "") for block in result.get("content", []) if isinstance(block, dict))
        try:
            health = (json.loads(text).get("data") or {}).get("studioDesignHealth") or {}
        except (ValueError, AttributeError):
            return []
        if health.get("ok", True):
            return []
        return [str(problem) for problem in health.get("problems", [])]
