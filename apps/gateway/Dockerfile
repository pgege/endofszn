FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim

WORKDIR /app/gateway

ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy

COPY apps/gateway/pyproject.toml apps/gateway/uv.lock ./
COPY apps/gateway/vendor ./vendor
RUN uv sync --frozen --no-dev --no-install-project

COPY apps/gateway/config.docker.yaml ./
COPY apps/commerce/openapi/commerce.agent.json /app/commerce/openapi/commerce.agent.json

EXPOSE 8091

CMD ["uv", "run", "--no-dev", "--no-project", "lcgw", "serve", "-c", "config.docker.yaml"]
