from pathlib import Path

from kaboo_workflows import load_config

CONFIG = load_config(Path(__file__).resolve().parent.parent / "merchant.yaml")


def test_the_merchant_assistant_is_one_agent_with_its_computer():
    assert list(CONFIG.agents) == ["assistant"]
    assert CONFIG.entry == "assistant"
    workspace = CONFIG.mcp_clients["workspace"]
    assert workspace.params["tool_filters"]["allowed"] == ["workspace___sandbox_run"]


def test_changes_ask_the_person_first():
    assert CONFIG.agents["assistant"].interrupt.tool_approvals is True


def test_the_assistant_asks_the_person_through_the_browser():
    assert "ask_user" in CONFIG.agents["assistant"].client_tools
