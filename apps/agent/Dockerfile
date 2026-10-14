# Built for linux/arm64 for AgentCore Runtime:
#   docker buildx build --platform linux/arm64 --provenance=false -t endofszn/agent .
FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim

WORKDIR /app

ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-install-project --no-dev

COPY . .
RUN uv sync --frozen --no-dev

# 8101 locally and in compose; AgentCore Runtime sets PORT=8080.
EXPOSE 8101 8080

CMD ["uv", "run", "--no-dev", "python", "serve.py", "--host", "0.0.0.0"]
