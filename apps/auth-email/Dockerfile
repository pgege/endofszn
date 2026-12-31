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
RUN yarn workspaces focus @endofszn/auth-email

COPY tsconfig.base.json ./
COPY apps/auth-email ./apps/auth-email
RUN cd apps/auth-email && yarn build \
 && cd /app && yarn workspaces focus --production @endofszn/auth-email

# Cognito's custom email sender runs on Lambda (Node 24), as a container image.
FROM public.ecr.aws/lambda/nodejs:24

# Packages live with the workspace (nmHoistingLimits: workspaces), production ones only.
COPY --from=builder /app/apps/auth-email/node_modules ${LAMBDA_TASK_ROOT}/node_modules
COPY --from=builder /app/apps/auth-email/dist ${LAMBDA_TASK_ROOT}

CMD ["handler.handler"]
