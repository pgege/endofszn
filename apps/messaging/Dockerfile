FROM node:24-alpine AS builder

WORKDIR /app

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn/releases ./.yarn/releases
COPY .yarn/patches ./.yarn/patches
COPY apps/api/package.json ./apps/api/
COPY apps/auth-email/package.json ./apps/auth-email/
COPY apps/commerce/package.json ./apps/commerce/
COPY apps/messaging/package.json ./apps/messaging/
COPY apps/skills/package.json ./apps/skills/
COPY apps/web/package.json ./apps/web/
COPY apps/workspace/package.json ./apps/workspace/
COPY libs/email/package.json ./libs/email/
COPY libs/messaging-contract/package.json ./libs/messaging-contract/
COPY libs/service-kit/package.json ./libs/service-kit/
COPY libs/storefront-kit/package.json ./libs/storefront-kit/
COPY libs/store-brand/package.json ./libs/store-brand/
RUN yarn workspaces focus @endofszn/messaging @endofszn/service-kit @endofszn/email @endofszn/messaging-contract @endofszn/store-brand

COPY tsconfig.base.json ./
COPY libs/service-kit ./libs/service-kit
COPY libs/store-brand ./libs/store-brand
COPY libs/messaging-contract ./libs/messaging-contract
COPY libs/email ./libs/email
COPY apps/messaging ./apps/messaging
RUN yarn workspace @endofszn/service-kit build \
 && yarn workspace @endofszn/store-brand build \
 && yarn workspace @endofszn/messaging-contract build \
 && yarn workspace @endofszn/email build \
 && cd apps/messaging && yarn prisma generate --config=prisma.config.ts && yarn build

FROM node:24-alpine

ENV NODE_ENV=production

COPY --from=builder /app /app

WORKDIR /app/apps/messaging

EXPOSE 3104

# Migrations run as a one-off task before rollout (scripts/infra/migrate.sh <env> messaging), with this image.
CMD ["node", "dist/main.js"]
