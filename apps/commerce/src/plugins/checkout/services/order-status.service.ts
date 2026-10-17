import { Injectable } from '@nestjs/common';
import { ID, normalizeEmailAddress, Order, OrderService, RequestContext, TransactionalConnection } from '@vendure/core';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { StoreDomain } from '../../stores/entities/store-domain.entity';
import { addressOf, storefrontUrlFor } from '../../stores/services/store-domain.service';

const LINK_DAYS = 30;

export interface OrderStatusLink {
    code: string;
    token: string;
    expiresAt: Date;
}

@Injectable()
export class OrderStatusService {
    private readonly key = createHmac('sha256', process.env.VENDURE_COOKIE_SECRET ?? 'endofszn-local-cookie-secret')
        .update('endofszn-order-status-link')
        .digest();

    constructor(
        private connection: TransactionalConnection,
        private orderService: OrderService,
    ) {}

    linkFor(channelId: ID, code: string): OrderStatusLink {
        const expires = Math.floor(Date.now() / 1000) + LINK_DAYS * 86_400;
        return { code, token: `${expires}.${this.sign(channelId, code, expires)}`, expiresAt: new Date(expires * 1000) };
    }

    async statusUrl(ctx: RequestContext, code: string): Promise<string> {
        const domain = await this.connection.getRepository(ctx, StoreDomain).findOne({ where: { channelId: ctx.channelId, primary: true } });
        const base = domain ? storefrontUrlFor(addressOf(domain.hostname)) : '';
        const { token } = this.linkFor(ctx.channelId, code);
        return `${base}/orders/${encodeURIComponent(code)}?token=${encodeURIComponent(token)}`;
    }

    async orderByToken(ctx: RequestContext, code: string, token: string): Promise<Order | undefined> {
        if (!this.verify(ctx.channelId, code, token)) {
            return undefined;
        }
        const order = await this.orderService.findOneByCode(ctx, code);
        return order?.orderPlacedAt ? order : undefined;
    }

    async linkByEmail(ctx: RequestContext, code: string, emailAddress: string): Promise<OrderStatusLink | undefined> {
        const order = await this.orderService.findOneByCode(ctx, code.trim(), ['customer']);
        const placedWith = order?.customer?.emailAddress ? normalizeEmailAddress(order.customer.emailAddress) : undefined;
        if (!order?.orderPlacedAt || !placedWith || placedWith !== normalizeEmailAddress(emailAddress)) {
            return undefined;
        }
        return this.linkFor(ctx.channelId, order.code);
    }

    private sign(channelId: ID, code: string, expires: number): string {
        return createHmac('sha256', this.key).update(`${String(channelId)}:${code}:${expires}`).digest('base64url');
    }

    private verify(channelId: ID, code: string, token: string): boolean {
        const [expiresText, signature] = token.split('.');
        const expires = Number(expiresText);
        if (!signature || !Number.isInteger(expires) || expires * 1000 < Date.now()) {
            return false;
        }
        const expected = Buffer.from(this.sign(channelId, code, expires));
        const given = Buffer.from(signature);
        return expected.length === given.length && timingSafeEqual(expected, given);
    }
}
