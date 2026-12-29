import { Injectable, OnModuleDestroy } from '@nestjs/common';
import {
    ActiveOrderService,
    ConfigService,
    Order,
    OrderService,
    RequestContext,
    SessionService,
    TransactionalConnection,
    User,
    UserInputError,
} from '@vendure/core';
import { setSessionToken } from '@vendure/core/dist/api/common/set-session-token';
import type { Request, Response } from 'express';
import Redis from 'ioredis';
import { createHash, randomBytes } from 'node:crypto';
import { redisConnection } from '../../../redis';
import { StoreDomain } from '../../stores/entities/store-domain.entity';
import { isPreviewRequest } from '../../designs/services/preview-carts';

const LINK_TTL_SECONDS = 600;
const STRATEGY = 'endofszn-checkout';

interface HandoffRecord {
    channelId: string;
    orderId: string;
    userId: string | null;
    returnUrl: string | null;
    preview: boolean;
}

export function checkoutOrigin(): string {
    return (process.env.CHECKOUT_ORIGIN ?? 'http://checkout.localhost:4210').replace(/\/+$/, '');
}

const keyOf = (code: string) => `endofszn:checkout-link:${createHash('sha256').update(code).digest('hex')}`;

/**
 * The hand-off from a store's own site to EndofSzn's checkout host, so a store design's code never runs on payment
 * pages. The site asks for a one-time link for its cart; the checkout host redeems it once, within ten minutes,
 * and gets its own session with the same cart (signed in, for shoppers who were).
 */
@Injectable()
export class CheckoutHandoffService implements OnModuleDestroy {
    private readonly redis = new Redis({ ...redisConnection, lazyConnect: true, maxRetriesPerRequest: 1 });

    constructor(
        private connection: TransactionalConnection,
        private activeOrders: ActiveOrderService,
        private orders: OrderService,
        private sessions: SessionService,
        private config: ConfigService,
    ) {}

    async create(ctx: RequestContext, returnUrl?: string | null): Promise<{ url: string; expiresAt: Date }> {
        const active = ctx.session ? await this.activeOrders.getActiveOrder(ctx, undefined) : undefined;
        const order = active ? await this.orders.findOne(ctx, active.id) : undefined;
        if (!order || !order.lines?.length) throw new UserInputError('Your cart is empty');
        const code = randomBytes(24).toString('base64url');
        const record: HandoffRecord = {
            channelId: String(ctx.channelId),
            orderId: String(order.id),
            userId: ctx.activeUserId != null ? String(ctx.activeUserId) : null,
            returnUrl: await this.safeReturn(ctx, returnUrl),
            preview: isPreviewRequest(ctx) || !!(order.customFields as { previewDesign?: string | null }).previewDesign,
        };
        await this.redis.set(keyOf(code), JSON.stringify(record), 'EX', LINK_TTL_SECONDS);
        return { url: `${checkoutOrigin()}/${encodeURIComponent(ctx.channel.code)}/c/${code}`, expiresAt: new Date(Date.now() + LINK_TTL_SECONDS * 1000) };
    }

    async redeem(ctx: RequestContext, code: string, req: Request, res: Response): Promise<{ returnUrl: string | null; preview: boolean }> {
        const raw = /^[A-Za-z0-9_-]{20,64}$/.test(code) ? await this.redis.getdel(keyOf(code)) : null;
        if (!raw) throw new UserInputError('This checkout link has expired or was already used. Go back to the store and press Checkout again.');
        const record = JSON.parse(raw) as HandoffRecord;
        if (record.channelId !== String(ctx.channelId)) throw new UserInputError('This checkout link belongs to another store');
        const order = await this.orders.findOne(ctx, record.orderId);
        if (!order || !order.active || order.orderPlacedAt) throw new UserInputError('This cart has already been checked out');
        let token: string;
        if (record.userId) {
            const user = await this.connection.getRepository(ctx, User).findOne({ where: { id: record.userId }, relations: { roles: { channels: true } } });
            if (!user) throw new UserInputError('Sign in at the store again, then press Checkout');
            token = (await this.sessions.createNewAuthenticatedSession(ctx, user, STRATEGY)).token;
        } else if (ctx.session?.token && !ctx.session.user) {
            token = ctx.session.token;
        } else {
            token = (await this.sessions.createAnonymousSession()).token;
        }
        const session = await this.sessions.getSessionFromToken(token);
        if (!session) throw new UserInputError('The checkout could not start. Go back to the store and press Checkout again.');
        setSessionToken({ sessionToken: token, rememberMe: false, authOptions: this.config.authOptions as never, req, res });
        await this.sessions.setActiveOrder(ctx, session, order as Order);
        return { returnUrl: record.returnUrl, preview: record.preview };
    }

    async isPreview(ctx: RequestContext): Promise<boolean> {
        const order = ctx.session ? await this.activeOrders.getActiveOrder(ctx, undefined) : undefined;
        return !!(order?.customFields as { previewDesign?: string | null } | undefined)?.previewDesign;
    }

    private async safeReturn(ctx: RequestContext, value?: string | null): Promise<string | null> {
        if (!value) return null;
        let url: URL;
        try {
            url = new URL(value);
        } catch {
            return null;
        }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
        // A design's preview (served by the workspace service under its own path) of this store.
        const preview = process.env.WORKSPACE_PREVIEW_ORIGIN ?? 'http://localhost:3106';
        if (url.origin === new URL(preview).origin && url.pathname.startsWith(`/api/agent/workspace/previews/${ctx.channel.code}/`)) return url.toString();
        const domains = await this.connection.getRepository(ctx, StoreDomain).find({ where: { channelId: ctx.channelId } });
        return domains.some(domain => domain.hostname === url.hostname) ? url.toString() : null;
    }

    async onModuleDestroy() {
        await this.redis.quit().catch(() => undefined);
    }
}
