from pathlib import Path

from kaboo_workflows import load_config

HERE = Path(__file__).resolve().parent.parent
MERCHANT = load_config(HERE / "merchant.yaml")
SHOPPER = load_config(HERE / "config.yaml")


def test_no_assistant_gets_a_fetch_tool_for_files():
    # Files are opened in the computer (eos files get); a tool that can't reach them is never attached.
    assert MERCHANT.attachments.tool is False
    assert SHOPPER.attachments.tool is False


def test_attached_files_are_listed_never_sent():
    # Both assistants list the files a message comes with (the reference manifest) and never get their bytes:
    # nothing inline, and no address or credentials to fetch them with.
    for config in (MERCHANT, SHOPPER):
        assert config.attachments.default == "reference"
        assert config.attachments.base_url is None
        assert config.attachments.authorization is None
        for agent in config.agents.values():
            assert agent.attachments is None or not agent.attachments.inline
