import json
from types import SimpleNamespace

from finish_check import FinishCheck

DESIGN = "631c80d4-01a1-438d-b9b2-4099da2b7d04"
COMMAND = "mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { output } }"


class FakeClient:
    def __init__(self, answers):
        self.answers = list(answers)
        self.calls = []

    async def call_tool_async(self, tool_use_id, name, arguments, meta=None):
        self.calls.append(arguments)
        health = self.answers.pop(0) if self.answers else {"ok": True, "problems": []}
        return {"status": "success", "content": [{"text": json.dumps({"data": {"studioDesignHealth": health}})}]}


def _agent(client):
    tool = SimpleNamespace(mcp_client=client, mcp_tool=SimpleNamespace(name="merchant___run_query"))
    return SimpleNamespace(tool_registry=SimpleNamespace(registry={"merchant___run_query": tool}))


def _edit(hook, document=COMMAND, variables=None, status="success"):
    use = {"name": "merchant___run_mutation", "input": {"document": document, "variables": variables if variables is not None else {"design": DESIGN, "command": "sed -i 's/a/b/' app/x.tsx"}}}
    hook._seen(SimpleNamespace(tool_use=use, result={"status": status}))


async def _end(hook, agent, stop_reason="end_turn"):
    event = SimpleNamespace(agent=agent, result=SimpleNamespace(stop_reason=stop_reason), resume=None)
    await hook._finish(event)
    return event.resume


async def test_sends_the_assistant_back_at_most_twice():
    broken = {"ok": False, "problems": ["The home page throws: Error: Boom"]}
    client = FakeClient([broken, broken, broken])
    hook, agent = FinishCheck(), _agent(client)
    _edit(hook)
    first = await _end(hook, agent)
    assert "The home page throws: Error: Boom" in first and DESIGN in first
    assert "telling the person plainly what's left" in first
    assert await _end(hook, agent) is not None
    assert await _end(hook, agent) is None
    assert len(client.calls) == 2


async def test_a_healthy_design_ends_the_turn():
    client = FakeClient([{"ok": True, "problems": []}])
    hook, agent = FinishCheck(), _agent(client)
    _edit(hook)
    assert await _end(hook, agent) is None
    assert client.calls == [{"document": client.calls[0]["document"], "variables": {"design": DESIGN}}]


async def test_turns_without_design_edits_are_not_checked():
    client = FakeClient([])
    hook, agent = FinishCheck(), _agent(client)
    _edit(hook, document="mutation { updateStoreProfile(input: { name: \"x\" }) { name } }")
    _edit(hook, status="error")
    assert await _end(hook, agent) is None
    assert client.calls == []


async def test_waits_while_the_turn_is_paused_for_the_person():
    client = FakeClient([{"ok": False, "problems": ["Type error in app/x.tsx:1: no"]}])
    hook, agent = FinishCheck(), _agent(client)
    _edit(hook, variables=json.dumps({"design": DESIGN, "command": "true"}))
    assert await _end(hook, agent, stop_reason="interrupt") is None
    assert client.calls == []
    assert "Type error in app/x.tsx:1" in await _end(hook, agent)


async def test_finds_a_design_written_into_the_document():
    client = FakeClient([{"ok": False, "problems": ["Lint error in app/x.tsx:2: no"]}])
    hook, agent = FinishCheck(), _agent(client)
    _edit(hook, document=f'mutation {{ runStudioCommand(design: "{DESIGN}", command: "true") {{ output }} }}', variables={})
    assert DESIGN in await _end(hook, agent)
