import { type PreviewGrant, previewSecret, STUDIO_PREVIEW_HEADER, verifyPreviewToken } from '@endofszn/studio-contract';
import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { EventBus, Logger, Order, OrderEvent, OrderProcess, OrderState, RequestContext, TransactionalConnection } from '@vendure/core';

type HeaderSource = { headers?: Record<string, string | string[] | undefined> } | undefined;

const KEEP_HOURS = 24;

function previewHeader(req: HeaderSource): string | null {
    const value = req?.headers?.[STUDIO_PREVIEW_HEADER];
    return (Array.isArray(value) ? value[0] : value) || null;
}

export function isPreviewRequest(ctx: RequestContext): boolean {
    return previewHeader(ctx.req as HeaderSource) !== null;
}

export function previewGrantOf(ctx: RequestContext): PreviewGrant | null {
    const token = previewHeader(ctx.req as HeaderSource);
    if (!token) return null;
    const grant = verifyPreviewToken(previewSecret(process.env.COMMERCE_INTERNAL_KEY ?? '', process.env.STUDIO_PREVIEW_SECRET), token);
    return typeof grant === 'string' || grant.store !== ctx.channel.code ? null : grant;
}

export const PREVIEW_PAYMENT_MESSAGE = 'This is a preview of a design, so checkout stops before payment and nothing is charged.';

export const previewCartProcess: OrderProcess<OrderState> = {
    onTransitionStart(_from, to, { ctx, order }) {
        if (to !== 'ArrangingPayment') return;
        if ((order.customFields as { previewDesign?: string | null }).previewDesign || isPreviewRequest(ctx)) return PREVIEW_PAYMENT_MESSAGE;
    },
};

/**
 * Carts made in a design's preview: marked with the design when they're created, never paid for (the order
 * process stops them before payment), left out of analytics, and removed after a day.
 */
@Injectable()
export class PreviewCartService implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private connection: TransactionalConnection,
    ) {}

    onApplicationBootstrap() {
        this.eventBus.ofType(OrderEvent).subscribe(event => {
            if (event.type !== 'created') return;
            const grant = previewGrantOf(event.ctx);
            if (!grant) return;
            void this.connection.rawConnection
                .getRepository(Order)
                .update(event.order.id, { customFields: { previewDesign: grant.design } } as never)
                .catch(error => Logger.warn(`Marking preview cart ${String(event.order.id)} failed: ${String(error)}`, 'PreviewCarts'));
        });
    }

    async removeOld(): Promise<{ carts: number }> {
        const cutoff = new Date(Date.now() - KEEP_HOURS * 3_600_000);
        return this.connection.rawConnection.transaction(async manager => {
            const carts: Array<{ id: number }> = await manager.query(
                `SELECT o.id FROM "order" o
                 WHERE o."customFieldsPreviewdesign" IS NOT NULL AND o."orderPlacedAt" IS NULL AND o."updatedAt" < $1
                   AND o."aggregateOrderId" IS NULL
                   AND NOT EXISTS (SELECT 1 FROM "order" seller WHERE seller."aggregateOrderId" = o.id)`,
                [cutoff],
            );
            const ids = carts.map(cart => cart.id);
            if (ids.length) {
                await manager.query(`UPDATE session SET "activeOrderId" = NULL WHERE "activeOrderId" = ANY($1)`, [ids]);
                await manager.query(`DELETE FROM payment WHERE "orderId" = ANY($1)`, [ids]);
                await manager.query(`DELETE FROM "order" WHERE id = ANY($1)`, [ids]);
            }
            return { carts: ids.length };
        });
    }
}
