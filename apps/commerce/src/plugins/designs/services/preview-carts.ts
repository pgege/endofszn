import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { EventBus, Logger, Order, OrderEvent, OrderProcess, OrderState, RequestContext, TransactionalConnection } from '@vendure/core';

type HeaderSource = { headers?: Record<string, string | string[] | undefined> } | undefined;

const KEEP_HOURS = 24;

/**
 * Where the workspace service serves a commit's preview (`/api/agent/workspace/previews/<store>/<commit>/<key>/`). A
 * preview's pages call the Shop API on the same origin, so the browser's Referer names the preview.
 */
const PREVIEW_PAGE = /^\/api\/agent\/workspace\/previews\/([a-z0-9][a-z0-9-]*)\/([0-9a-f]{40}|[0-9a-f]{64})\//;

/**
 * The design commit a Shop API call comes from, when it comes from one of this store's previews. The Referer only
 * ever restricts a cart (no payment, no analytics), so a forged one costs the forger alone.
 */
export function previewCommitOf(ctx: RequestContext): string | null {
    const headers = (ctx.req as HeaderSource)?.headers;
    const value = headers?.referer;
    const referer = Array.isArray(value) ? value[0] : value;
    if (!referer) return null;
    let pathname: string;
    try {
        pathname = new URL(referer).pathname;
    } catch {
        return null;
    }
    const match = PREVIEW_PAGE.exec(pathname);
    return match && match[1] === ctx.channel.code ? match[2] : null;
}

export function isPreviewRequest(ctx: RequestContext): boolean {
    return previewCommitOf(ctx) !== null;
}

export const PREVIEW_PAYMENT_MESSAGE = 'This is a preview of a design, so checkout stops before payment and nothing is charged.';

export const previewCartProcess: OrderProcess<OrderState> = {
    onTransitionStart(_from, to, { ctx, order }) {
        if (to !== 'ArrangingPayment') return;
        if ((order.customFields as { previewDesign?: string | null }).previewDesign || isPreviewRequest(ctx)) return PREVIEW_PAYMENT_MESSAGE;
    },
};

/**
 * Carts made in a design's preview: marked with the preview's commit when they're created, never paid for (the order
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
            const commit = previewCommitOf(event.ctx);
            if (!commit) return;
            void this.connection.rawConnection
                .getRepository(Order)
                .update(event.order.id, { customFields: { previewDesign: commit } } as never)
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
