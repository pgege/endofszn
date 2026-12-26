FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim

WORKDIR /app/gateway

ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy

# uv installs localcore-gateway from its git tag.
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*

COPY apps/gateway/pyproject.toml apps/gateway/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY apps/gateway/config.docker.yaml ./

EXPOSE 8091

CMD ["uv", "run", "--no-dev", "--no-project", "lcgw", "serve", "-c", "config.docker.yaml"]
