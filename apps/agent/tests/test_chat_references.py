from ag_ui.core import AssistantMessage, ImageInputContent, InputContentUrlSource, RunAgentInput, TextInputContent, UserMessage

from serve import _chat_references


def picture(file_id: str, name: str) -> ImageInputContent:
    return ImageInputContent(
        type="image",
        source=InputContentUrlSource(type="url", value=f"/api/commerce/assistant-files/{file_id}", mime_type="image/jpeg"),
        metadata={"kaboo_id": file_id, "kaboo_kind": "file", "kaboo_name": name},
    )


def run_input(*messages) -> RunAgentInput:
    return RunAgentInput(thread_id="thread", run_id="run", messages=list(messages))


def test_files_attached_earlier_stay_available():
    references = _chat_references(
        run_input(
            UserMessage(id="1", role="user", content=[TextInputContent(type="text", text="the tote"), picture("a", "tote.jpg"), picture("b", "dock.jpg")]),
            AssistantMessage(id="2", role="assistant", content="Got them"),
            UserMessage(id="3", role="user", content="now try to create the store"),
        )
    )
    assert [(reference.id, reference.name, reference.transport) for reference in references] == [
        ("a", "tote.jpg", "attachment"),
        ("b", "dock.jpg", "attachment"),
    ]


def test_a_file_sent_twice_is_listed_once():
    references = _chat_references(
        run_input(
            UserMessage(id="1", role="user", content=[picture("a", "tote.jpg")]),
            UserMessage(id="2", role="user", content=[TextInputContent(type="text", text="again"), picture("a", "tote.jpg")]),
        )
    )
    assert [reference.id for reference in references] == ["a"]
