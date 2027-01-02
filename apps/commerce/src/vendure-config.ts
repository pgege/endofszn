import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { AssetServerPlugin, configureS3AssetStorage } from '@vendure/asset-server-plugin';
import {
    DefaultSchedulerPlugin,
    DefaultSearchPlugin,
    dummyPaymentHandler,
    RedisCachePlugin,
    VendureConfig,
} from '@vendure/core';
import { DashboardPlugin } from '@vendure/dashboard/plugin';
import { GraphiqlPlugin } from '@vendure/graphiql-plugin';
import { BullMQJobQueuePlugin } from '@vendure/job-queue-plugin/package/bullmq';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { JsonLogger, requestLog } from './logging';
import { ActivityPlugin } from './plugins/activity/activity.plugin';
import { AnalyticsPlugin } from './plugins/analytics/analytics.plugin';
import { AssistantPlugin } from './plugins/assistant/assistant.plugin';
import { BrandPlugin } from './plugins/brand/brand.plugin';
import { LiveEventsPlugin } from './plugins/live-events/live-events.plugin';
import { CheckoutPlugin } from './plugins/checkout/checkout.plugin';
import { PaymentsPlugin } from './plugins/payments/payments.plugin';
import { PicturesPlugin } from './plugins/pictures/pictures.plugin';
import { SkillsPlugin } from './plugins/skills/skills.plugin';
import { DesignsPlugin } from './plugins/designs/designs.plugin';
import { MessagingPlugin } from './plugins/messaging/messaging.plugin';
import { WebPlugin } from './plugins/web/web.plugin';
import { ShipmentsPlugin } from './plugins/shipments/shipments.plugin';
import { StoresPlugin } from './plugins/stores/stores.plugin';
import { TeamPlugin } from './plugins/team/team.plugin';
import { TenancyPlugin } from './plugins/tenancy/tenancy.plugin';
import { redisConnection } from './redis';
import { IS_DEV } from './environment';

const IS_COMPILED = __filename.endsWith('.js');
const port = Number(process.env.COMMERCE_PORT ?? 3101);
const publicUrl = process.env.COMMERCE_PUBLIC_URL?.replace(/\/$/, '');
const assetBucket = process.env.COMMERCE_ASSET_BUCKET;

export const config: VendureConfig = {
    apiOptions: {
        port,
        adminApiPath: 'admin-api',
        shopApiPath: 'shop-api',
        trustProxy: IS_DEV ? false : 1,
        csrfPrevention: true,
        cors: {
            origin: IS_DEV
                ? true
                : (process.env.CORS_ORIGINS?.split(',').map(o => o.trim()).filter(Boolean) ?? []),
            credentials: true,
        },
        middleware: IS_DEV ? [] : [{ route: '/', handler: requestLog, beforeListen: true }],
    },
    ...(IS_DEV ? {} : { logger: new JsonLogger() }),
    authOptions: {
        tokenMethod: ['cookie', 'bearer'],
        requireVerification: false,
        superadminCredentials: {
            identifier: process.env.VENDURE_SUPERADMIN_USERNAME ?? 'superadmin',
            password: process.env.VENDURE_SUPERADMIN_PASSWORD ?? randomBytes(32).toString('hex'),
        },
        sessionDuration: '30d',
        cookieOptions: {
            secret: process.env.VENDURE_COOKIE_SECRET ?? 'endofszn-local-cookie-secret',
            name: { shop: 'endofszn-shop-session', admin: 'endofszn-admin-session' },
            httpOnly: true,
            sameSite: 'lax',
            secure: !IS_DEV,
            maxAge: 30 * 24 * 60 * 60 * 1000,
        },
    },
    dbConnectionOptions: {
        type: 'postgres',
        url: process.env.COMMERCE_DATABASE_URL,
        synchronize: false,
        migrations: [path.join(__dirname, './migrations/*.+(js|ts)')],
        logging: false,
    },
    paymentOptions: {
        // Vendure's test handler places orders without money: development only.
        paymentMethodHandlers: IS_DEV ? [dummyPaymentHandler] : [],
    },
    customFields: {},
    plugins: [
        ...(IS_DEV ? [GraphiqlPlugin.init()] : []),
        AssetServerPlugin.init({
            route: 'media',
            assetUploadDir: path.join(__dirname, '../static/assets'),
            assetUrlPrefix: publicUrl ? `${publicUrl}/media/` : undefined,
            ...(assetBucket
                ? {
                      storageStrategyFactory: configureS3AssetStorage({
                          bucket: assetBucket,
                          credentials: fromNodeProviderChain(),
                          nativeS3Configuration: { region: process.env.AWS_REGION ?? 'us-east-1' },
                      }),
                  }
                : {}),
        }),
        DefaultSchedulerPlugin.init(),
        BullMQJobQueuePlugin.init({
            connection: { ...redisConnection, maxRetriesPerRequest: null },
            // Messaging's outbox retries for about 2.5 hours (5s doubling); the sweep tries a row again hourly after that.
            setRetries: queueName => ({ 'apply-collection-filters': 4, 'messaging-outbox': 11 })[queueName] ?? 0,
            setBackoff: () => ({ type: 'exponential', delay: 5000 }),
        }),
        RedisCachePlugin.init({
            redisOptions: redisConnection,
            namespace: 'endofszn-commerce',
        }),
        DefaultSearchPlugin.init({ bufferUpdates: false, indexStockStatus: true }),
        DashboardPlugin.init({
            route: 'dashboard',
            viteDevServerPort: Number(process.env.DASHBOARD_DEV_PORT ?? 3102),
            appDir: IS_COMPILED ? path.join(__dirname, 'dashboard') : path.join(__dirname, '../dist/dashboard'),
        }),
        TenancyPlugin,
        StoresPlugin,
        PaymentsPlugin,
        AnalyticsPlugin,
        BrandPlugin,
        CheckoutPlugin,
        ShipmentsPlugin,
        TeamPlugin,
        AssistantPlugin,
        PicturesPlugin,
        WebPlugin,
        SkillsPlugin,
        DesignsPlugin,
        MessagingPlugin,
        ActivityPlugin,
        LiveEventsPlugin,
    ],
};
