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
RUN yarn workspaces focus @endofszn/review @endofszn/service-kit

COPY tsconfig.base.json ./
COPY libs/service-kit ./libs/service-kit
COPY apps/review ./apps/review
RUN yarn workspace @endofszn/service-kit build \
 && cd apps/review && yarn build

FROM mcr.microsoft.com/playwright:v1.61.1-noble

ENV NODE_ENV=production

COPY --from=builder /app /app

WORKDIR /app/apps/review

USER pwuser

EXPOSE 3104

CMD ["node", "dist/main.js"]
