import json
from types import SimpleNamespace

import pictures_hook
from pictures_hook import InlinePictures, files_in, sized

JPEG = b"\xff\xd8\xff\xe0" + b"0" * 32
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


def _result(body):
    return {"toolUseId": "t1", "status": "success", "content": [{"text": json.dumps(body)}]}


def _shot(index, file):
    return {"url": f"(image {index} below)", "width": 1440, "height": 900, "file": file}


async def _run(tool, result, monkeypatch, answers):
    asked = []

    def fake_fetch(url):
        asked.append(url)
        return answers.get(url.split("?")[0])

    monkeypatch.setattr(pictures_hook, "fetch_reference_bytes", fake_fetch)
    event = SimpleNamespace(tool_use={"name": tool, "input": {}}, result=result)
    await InlinePictures()._add(event)
    return event.result, asked


async def test_adds_the_pictures_a_result_names(monkeypatch):
    body = {"data": {"studioPreviewShot": _shot(1, "/api/commerce/assistant-files/7"), "asset": {"picture": _shot(2, "http://localhost:3101/media/preview/a.jpg")}}}
    answers = {"/api/commerce/assistant-files/7": JPEG, "http://localhost:3101/media/preview/a.jpg": PNG}
    result, asked = await _run("merchant___run_query", _result(body), monkeypatch, answers)
    assert asked == ["/api/commerce/assistant-files/7?max=1024", "http://localhost:3101/media/preview/a.jpg?w=1024&h=1024&mode=resize"]
    assert [block.get("image", {}).get("format") for block in result["content"][1:]] == ["jpeg", "png"]
    assert result["content"][0]["text"] == json.dumps(body)


async def test_leaves_results_that_already_carry_pictures(monkeypatch):
    result = _result({"data": {"shot": _shot(1, "/api/commerce/assistant-files/7")}})
    result["content"].append({"image": {"format": "jpeg", "source": {"bytes": JPEG}}})
    unchanged, asked = await _run("merchant___run_query", result, monkeypatch, {})
    assert asked == [] and len(unchanged["content"]) == 2


async def test_only_graphql_tools_and_only_real_pictures(monkeypatch):
    body = {"data": {"shot": _shot(1, "/api/commerce/assistant-files/7")}}
    other, asked = await _run("skills___load_skill", _result(body), monkeypatch, {"/api/commerce/assistant-files/7": JPEG})
    assert asked == [] and len(other["content"]) == 1
    html, _ = await _run("merchant___run_mutation", _result(body), monkeypatch, {"/api/commerce/assistant-files/7": b"<html>"})
    assert len(html["content"]) == 1


def test_at_most_four_pictures_in_order_and_truncated_text_still_finds_chat_files():
    body = {"data": {"shots": [_shot(index, f"/api/commerce/assistant-files/{index}") for index in (3, 1, 5, 2, 4)]}}
    text = json.dumps(body)
    assert files_in(text) == [f"/api/commerce/assistant-files/{index}" for index in (1, 2, 3, 4)]
    cut = text[: text.index('assistant-files/1"') + 20]
    assert files_in(cut) == ["/api/commerce/assistant-files/3", "/api/commerce/assistant-files/1"]


def test_sizes_asked_for():
    assert sized("/api/commerce/assistant-files/9") == "/api/commerce/assistant-files/9?max=1024"
    assert sized("https://shop.example/media/preview/x.webp?preset=thumb") == "https://shop.example/media/preview/x.webp?preset=thumb&w=1024&h=1024&mode=resize"


async def test_web_tools_answer_in_text_with_file_lines(monkeypatch):
    text = (
        "Browser 3 · phone · Example Domain\nhttps://example.com/\n"
        "Screenshots: (image 1 below), file: /api/commerce/assistant-files/12; (image 2 below), file: /api/commerce/assistant-files/13\n"
        "\nOutline (Untrusted content from the web: ...):\ne1 heading h1 \"Example Domain\""
    )
    result = {"toolUseId": "t1", "status": "success", "content": [{"text": text}]}
    files = {"/api/commerce/assistant-files/12": JPEG, "/api/commerce/assistant-files/13": PNG}
    for tool in ("merchant___browser_open", "merchant___browser_act", "merchant___browser_look", "merchant___web_search"):
        added, asked = await _run(tool, dict(result), monkeypatch, files)
        assert [block["image"]["format"] for block in added["content"][1:]] == ["jpeg", "png"], tool
        assert sorted(asked) == ["/api/commerce/assistant-files/12?max=1024", "/api/commerce/assistant-files/13?max=1024"]
    untouched, asked = await _run("merchant___browser_read", dict(result), monkeypatch, files)
    assert len(untouched["content"]) == 1 and asked == []
