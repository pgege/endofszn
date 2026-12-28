FROM node:24-bookworm-slim AS builder

WORKDIR /app

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn/releases ./.yarn/releases
COPY .yarn/patches ./.yarn/patches
COPY apps/api/package.json ./apps/api/
COPY apps/commerce/package.json ./apps/commerce/
COPY apps/preview/package.json ./apps/preview/
COPY apps/skills/package.json ./apps/skills/
COPY apps/studio/package.json ./apps/studio/
COPY apps/web/package.json ./apps/web/
COPY apps/workspace/package.json ./apps/workspace/
COPY libs/service-kit/package.json ./libs/service-kit/
COPY libs/storefront-kit/package.json ./libs/storefront-kit/
COPY libs/studio-contract/package.json ./libs/studio-contract/
COPY libs/store-brand/package.json ./libs/store-brand/
RUN yarn workspaces focus @endofszn/workspace @endofszn/service-kit

COPY tsconfig.base.json ./
COPY libs/service-kit ./libs/service-kit
COPY apps/commerce/graphql-overlay.yaml ./apps/commerce/graphql-overlay.yaml
COPY apps/workspace ./apps/workspace
RUN yarn workspace @endofszn/service-kit build \
 && cd apps/workspace && yarn build

# Debian, not Alpine: the service runs git (git http-backend for the designs) and Chromium (page checks, screenshots).
FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

COPY --from=builder /app /app
# A shared browser path: the service runs as the node user (uid 1000, the owner of the designs' EFS access point).
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN cd /app && npx --yes playwright-core@1.61.1 install --with-deps chromium && chmod -R a+rX /ms-playwright && rm -rf /var/lib/apt/lists/*
# The storefront template new designs start from.
COPY templates/storefront /app/templates/storefront
ENV WORKSPACE_TEMPLATE_DIR=/app/templates/storefront

WORKDIR /app/apps/workspace

EXPOSE 3106

USER node
CMD ["node", "dist/main.js"]
