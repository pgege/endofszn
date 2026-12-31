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

/** Where a hand-off lands on the checkout host: the cart's checkout, or the shopper's orders. */
export type HandoffPage = 'CHECKOUT' | 'ORDERS';

interface HandoffRecord {
    page: HandoffPage;
    channelId: string;
    /** The cart, for a checkout hand-off. */
    orderId: string | null;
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
 * and gets its own session with the same cart (signed in, for shoppers who were). A signed-in shopper's orders are
 * EndofSzn's pages on the checkout host too, reached by the same kind of link.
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
            page: 'CHECKOUT',
            channelId: String(ctx.channelId),
            orderId: String(order.id),
            userId: ctx.activeUserId != null ? String(ctx.activeUserId) : null,
            returnUrl: await this.safeReturn(ctx, returnUrl),
            preview: isPreviewRequest(ctx) || !!(order.customFields as { previewDesign?: string | null }).previewDesign,
        };
        return this.store(ctx, code, record);
    }

    /** A one-time link to the signed-in shopper's orders on the checkout host. */
    async createOrders(ctx: RequestContext, returnUrl?: string | null): Promise<{ url: string; expiresAt: Date }> {
        if (ctx.activeUserId == null) throw new UserInputError('Sign in to see your orders');
        const code = randomBytes(24).toString('base64url');
        const record: HandoffRecord = {
            page: 'ORDERS',
            channelId: String(ctx.channelId),
            orderId: null,
            userId: String(ctx.activeUserId),
            returnUrl: await this.safeReturn(ctx, returnUrl),
            preview: isPreviewRequest(ctx),
        };
        return this.store(ctx, code, record);
    }

    private async store(ctx: RequestContext, code: string, record: HandoffRecord): Promise<{ url: string; expiresAt: Date }> {
        await this.redis.set(keyOf(code), JSON.stringify(record), 'EX', LINK_TTL_SECONDS);
        return { url: `${checkoutOrigin()}/${encodeURIComponent(ctx.channel.code)}/c/${code}`, expiresAt: new Date(Date.now() + LINK_TTL_SECONDS * 1000) };
    }

    async redeem(ctx: RequestContext, code: string, req: Request, res: Response): Promise<{ page: HandoffPage; returnUrl: string | null; preview: boolean }> {
        const raw = /^[A-Za-z0-9_-]{20,64}$/.test(code) ? await this.redis.getdel(keyOf(code)) : null;
        if (!raw) throw new UserInputError('This link has expired or was already used. Go back to the store and try again.');
        const record = JSON.parse(raw) as HandoffRecord;
        if (record.channelId !== String(ctx.channelId)) throw new UserInputError('This link belongs to another store');
        if (record.page === 'ORDERS') {
            const user = record.userId ? await this.signedInUser(ctx, record.userId) : undefined;
            if (!user) throw new UserInputError('Sign in at the store again to see your orders');
            const token = (await this.sessions.createNewAuthenticatedSession(ctx, user, STRATEGY)).token;
            setSessionToken({ sessionToken: token, rememberMe: false, authOptions: this.config.authOptions as never, req, res });
            return { page: record.page, returnUrl: record.returnUrl, preview: record.preview };
        }
        const order = record.orderId ? await this.orders.findOne(ctx, record.orderId) : undefined;
        if (!order || !order.active || order.orderPlacedAt) throw new UserInputError('This cart has already been checked out');
        let token: string;
        if (record.userId) {
            const user = await this.signedInUser(ctx, record.userId);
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
        return { page: record.page, returnUrl: record.returnUrl, preview: record.preview };
    }

    private signedInUser(ctx: RequestContext, id: string): Promise<User | null> {
        return this.connection.getRepository(ctx, User).findOne({ where: { id }, relations: { roles: { channels: true } } });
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
