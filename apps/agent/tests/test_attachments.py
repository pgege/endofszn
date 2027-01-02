from pathlib import Path

from kaboo_workflows import load_config

HERE = Path(__file__).resolve().parent.parent
MERCHANT = load_config(HERE / "merchant.yaml")
SHOPPER = load_config(HERE / "config.yaml")


def test_no_assistant_gets_a_fetch_tool_for_files():
    # Files are opened in the computer (eos files get); a tool that can't reach them is never attached.
    assert MERCHANT.attachments.tool is False
    assert SHOPPER.attachments.tool is False


def test_chat_files_never_go_to_the_model():
    # The api's "Files in this chat" context makes the merchant assistant aware of every file; it opens them in its
    # computer. Nothing is sent inline, and no agent turns attachments back on for itself.
    for config in (MERCHANT, SHOPPER):
        assert config.attachments.default == "none"
        assert config.attachments.base_url is None
        assert config.attachments.authorization is None
        for agent in config.agents.values():
            assert agent.attachments is None or agent.attachments.enabled is False
