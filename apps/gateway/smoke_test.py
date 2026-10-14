"""Calls a tool through the running gateway the way the agent does.

Usage: SHOPPER_SESSION=<token> uv run python smoke_test.py
"""

import asyncio
import json
import os

from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

GATEWAY_URL = os.environ.get("GATEWAY_URL", "http://127.0.0.1:8091/mcp")


async def main() -> None:
    headers = {"Authorization": f"Bearer {os.environ['SHOPPER_SESSION']}"}
    async with streamablehttp_client(GATEWAY_URL, headers=headers) as (read, write, _):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            print("tools:", ", ".join(sorted(tool.name for tool in tools.tools)))
            result = await session.call_tool("commerce___search_products", {"query": "tee", "take": 3})
            payload = json.loads(result.content[0].text)
            print("search:", [product["name"] for product in payload["products"]])


asyncio.run(main())
