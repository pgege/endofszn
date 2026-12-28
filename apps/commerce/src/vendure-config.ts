import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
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
import { EmailPlugin } from '@vendure/email-plugin';
import { GraphiqlPlugin } from '@vendure/graphiql-plugin';
import { BullMQJobQueuePlugin } from '@vendure/job-queue-plugin/package/bullmq';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { EmailTemplateLoader } from './email';
import { JsonLogger, requestLog } from './logging';
import { ActivityPlugin } from './plugins/activity/activity.plugin';
import { AnalyticsPlugin } from './plugins/analytics/analytics.plugin';
import { AssistantPlugin } from './plugins/assistant/assistant.plugin';
import { BrandPlugin } from './plugins/brand/brand.plugin';
import { LiveEventsPlugin } from './plugins/live-events/live-events.plugin';
import { CheckoutPlugin } from './plugins/checkout/checkout.plugin';
import { orderConfirmationEmailHandler } from './plugins/checkout/email/order-confirmation.handler';
import { StudioPlugin } from './plugins/studio/studio.plugin';
import { PaymentsPlugin } from './plugins/payments/payments.plugin';
import { PicturesPlugin } from './plugins/pictures/pictures.plugin';
import { SkillsPlugin } from './plugins/skills/skills.plugin';
import { DesignsPlugin } from './plugins/designs/designs.plugin';
import { WebPlugin } from './plugins/web/web.plugin';
import { FilesPlugin } from './plugins/files/files.plugin';
import { StoresPlugin } from './plugins/stores/stores.plugin';
import { storeInvitationEmailHandler } from './plugins/team/email/store-invitation.handler';
import { TeamPlugin } from './plugins/team/team.plugin';
import { TenancyPlugin } from './plugins/tenancy/tenancy.plugin';
import { redisConnection } from './redis';

const IS_DEV = process.env.APP_ENV !== 'prod';
const IS_COMPILED = __filename.endsWith('.js');
const port = Number(process.env.COMMERCE_PORT ?? 3101);
const publicUrl = process.env.COMMERCE_PUBLIC_URL?.replace(/\/$/, '');
const assetBucket = process.env.COMMERCE_ASSET_BUCKET;
const emailFrom = process.env.EMAIL_FROM;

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
        paymentMethodHandlers: [dummyPaymentHandler],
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
            setRetries: queueName => ({ 'apply-collection-filters': 4 })[queueName] ?? 0,
            setBackoff: () => ({ type: 'exponential', delay: 5000 }),
        }),
        RedisCachePlugin.init({
            redisOptions: redisConnection,
            namespace: 'endofszn-commerce',
        }),
        DefaultSearchPlugin.init({ bufferUpdates: false, indexStockStatus: true }),
        EmailPlugin.init({
            ...(IS_DEV
                ? { devMode: true as const, outputPath: path.join(__dirname, '../static/email/test-emails'), route: 'mailbox' }
                : emailFrom
                  ? {
                        transport: {
                            type: 'ses' as const,
                            SES: { sesClient: new SESv2Client({ region: process.env.AWS_REGION ?? 'us-east-1' }), SendEmailCommand },
                        },
                    }
                  : { transport: { type: 'none' as const } }),
            handlers: [orderConfirmationEmailHandler, storeInvitationEmailHandler],
            templateLoader: new EmailTemplateLoader(),
            globalTemplateVars: {
                fromAddress: emailFrom ?? '"EndofSzn" <noreply@geeg.dev>',
            },
        }),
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
        StudioPlugin,
        CheckoutPlugin,
        TeamPlugin,
        AssistantPlugin,
        PicturesPlugin,
        WebPlugin,
        SkillsPlugin,
        DesignsPlugin,
        FilesPlugin,
        ActivityPlugin,
        LiveEventsPlugin,
    ],
};
