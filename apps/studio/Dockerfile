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
COPY apps/review/package.json ./apps/review/
COPY apps/skills/package.json ./apps/skills/
COPY apps/studio/package.json ./apps/studio/
COPY apps/web/package.json ./apps/web/
COPY libs/service-kit/package.json ./libs/service-kit/
COPY libs/storefront-kit/package.json ./libs/storefront-kit/
COPY libs/studio-contract/package.json ./libs/studio-contract/
COPY libs/storefront-design/package.json ./libs/storefront-design/
RUN yarn workspaces focus @endofszn/studio @endofszn/service-kit @endofszn/studio-contract

COPY tsconfig.base.json ./
COPY libs/service-kit ./libs/service-kit
COPY libs/studio-contract ./libs/studio-contract
COPY apps/studio ./apps/studio
RUN yarn workspace @endofszn/service-kit build \
 && yarn workspace @endofszn/studio-contract build \
 && cd apps/studio && yarn prisma generate --config=prisma.config.ts && yarn build

FROM node:24-bookworm-slim

ENV NODE_ENV=production

RUN apt-get update \
 && apt-get install -y --no-install-recommends git \
 && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app /app
COPY tools/studio-toolchain /app/tools/studio-toolchain

WORKDIR /app/apps/studio

USER node

EXPOSE 3105

CMD ["node", "dist/main.js"]
