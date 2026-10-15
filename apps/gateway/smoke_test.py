"""Calls a tool through the running gateway the way the agent does.

Usage: ASSISTANT_SESSION=<shopper assistant session> uv run python smoke_test.py
"""

import asyncio
import json
import os

from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

GATEWAY_URL = os.environ.get("GATEWAY_URL", "http://127.0.0.1:8091/mcp")
SEARCH = '{ search(input: { term: "tee", groupByProduct: true, take: 3 }) { items { productName } } }'


async def main() -> None:
    headers = {"Authorization": f"Bearer {os.environ['ASSISTANT_SESSION']}"}
    async with streamablehttp_client(GATEWAY_URL, headers=headers) as (read, write, _):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            print("tools:", ", ".join(sorted(tool.name for tool in tools.tools)))
            result = await session.call_tool("shopper___run_query", {"document": SEARCH})
            payload = json.loads(result.content[0].text)
            print("search:", [item["productName"] for item in payload["data"]["search"]["items"]])


asyncio.run(main())
