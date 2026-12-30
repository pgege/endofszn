FROM node:24-alpine AS builder

WORKDIR /app

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn/releases ./.yarn/releases
COPY .yarn/patches ./.yarn/patches
COPY apps/api/package.json ./apps/api/
COPY apps/commerce/package.json ./apps/commerce/
COPY apps/skills/package.json ./apps/skills/
COPY apps/web/package.json ./apps/web/
COPY apps/workspace/package.json ./apps/workspace/
COPY libs/service-kit/package.json ./libs/service-kit/
COPY libs/storefront-kit/package.json ./libs/storefront-kit/
COPY libs/store-brand/package.json ./libs/store-brand/
COPY apps/auth-email/package.json ./apps/auth-email/
COPY apps/messaging/package.json ./apps/messaging/
COPY libs/email/package.json ./libs/email/
COPY libs/messaging-contract/package.json ./libs/messaging-contract/
RUN yarn workspaces focus @endofszn/web

COPY tsconfig.base.json ./
COPY libs/store-brand ./libs/store-brand
COPY apps/web ./apps/web
RUN yarn workspace @endofszn/web build

FROM nginx:1.29-alpine

COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html

EXPOSE 8080
