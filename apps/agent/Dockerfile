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

# The environment's own Python, not `uv run`: AgentCore Runtime's filesystem is read-only, and `uv run`
# opens its cache and re-syncs at every start, which fails there before the agent starts.
ENV PATH="/app/.venv/bin:$PATH"
CMD ["python", "serve.py", "--host", "0.0.0.0"]
