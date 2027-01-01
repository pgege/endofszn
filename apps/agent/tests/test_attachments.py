from pathlib import Path

from ag_ui.core import ImageInputContent, InputContentUrlSource, RunAgentInput, TextInputContent, UserMessage
from kaboo_workflows import load_config
from kaboo_workflows.adapters import agui

HERE = Path(__file__).resolve().parent.parent
MERCHANT = load_config(HERE / "merchant.yaml")
SHOPPER = load_config(HERE / "config.yaml")


def picture(file_id: str, name: str) -> ImageInputContent:
    return ImageInputContent(
        type="image",
        source=InputContentUrlSource(type="url", value=f"/api/commerce/assistant-files/{file_id}?for=assistant", mime_type="image/jpeg"),
        metadata={"kaboo_id": file_id, "kaboo_kind": "file", "kaboo_name": name},
    )


def test_no_assistant_gets_a_fetch_tool_for_files():
    # Files are read in the computer (eos files get); a tool that can't reach them is never attached.
    assert MERCHANT.attachments.tool is False
    assert SHOPPER.attachments.tool is False


def test_the_new_messages_files_reach_the_merchant_model_with_the_runs_session():
    assert MERCHANT.agents["assistant"].attachments.enabled is True
    assert MERCHANT.agents["assistant"].attachments.inline is True
    assert MERCHANT.attachments.authorization == "forwarded_props:assistantSession"
    assert MERCHANT.attachments.base_url


def test_shoppers_attach_nothing():
    assert SHOPPER.attachments.default == "none"


def test_only_the_newest_message_files_are_inlined():
    # Earlier files aren't sent to the model again each turn: the api's "Files in this chat" context lists them all.
    references = agui._parse_references(
        RunAgentInput(
            thread_id="thread",
            run_id="run",
            state={},
            tools=[],
            context=[],
            forwarded_props={},
            messages=[
                UserMessage(id="1", role="user", content=[TextInputContent(type="text", text="the tote"), picture("1197", "tote.jpg")]),
                UserMessage(id="2", role="user", content=[TextInputContent(type="text", text="and the dock"), picture("1201", "dock.jpg")]),
            ],
        )
    )
    assert [(reference.id, reference.name) for reference in references] == [("1201", "dock.jpg")]
