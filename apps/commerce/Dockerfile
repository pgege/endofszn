FROM node:24-alpine AS builder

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
RUN yarn workspaces focus @endofszn/commerce @endofszn/service-kit @endofszn/store-brand @endofszn/studio-contract

COPY tsconfig.base.json ./
COPY libs/service-kit ./libs/service-kit
COPY libs/store-brand ./libs/store-brand
COPY libs/studio-contract ./libs/studio-contract
COPY apps/commerce ./apps/commerce
RUN yarn workspace @endofszn/service-kit build \
 && yarn workspace @endofszn/store-brand build \
 && yarn workspace @endofszn/studio-contract build \
 && cd apps/commerce && yarn build && NODE_OPTIONS=--max-old-space-size=6144 yarn build:dashboard

FROM node:24-alpine

ENV NODE_ENV=production

COPY --from=builder /app /app

WORKDIR /app/apps/commerce

EXPOSE 3101

CMD ["node", "dist/index.js"]
