from pathlib import Path

from kaboo_workflows import load_config

CONFIG = load_config(Path(__file__).resolve().parent.parent / "merchant.yaml")


def test_the_merchant_assistant_runs_with_its_experts_as_delegates():
    orchestration = CONFIG.orchestrations["merchant"]
    assert CONFIG.entry == "merchant"
    assert orchestration.mode == "delegate"
    assert orchestration.entry_name == "assistant"
    assert [connection.agent for connection in orchestration.connections] == ["ui_expert", "variation_builder"]


def test_the_ui_expert_can_only_read():
    expert = CONFIG.agents["ui_expert"]
    assert expert.mcp == ["reviewer"]
    assert expert.interrupt is None
    allowed = CONFIG.mcp_clients["reviewer"].params["tool_filters"]["allowed"]
    assert "merchant___run_mutation" not in allowed
    assert "merchant___run_query" in allowed


def test_a_variation_builder_changes_its_copy_with_approval_but_never_asks_the_person():
    builder = CONFIG.agents["variation_builder"]
    assert builder.interrupt.tool_approvals is True
    assert "ask_user" not in (builder.client_tools or [])
    assert "runStudioCommand(design: $design" in builder.system_prompt


def test_the_assistant_asks_the_person_through_the_browser():
    assert "ask_user" in CONFIG.agents["assistant"].client_tools
