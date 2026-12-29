import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { CollectionEvent, CollectionModificationEvent, EventBus, ProductEvent, ProductVariantEvent, RequestContext, StockMovementEvent } from '@vendure/core';
import { StoreEvent } from '../../stores/store.events';

const WORKSPACE_URL = () => (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');
/** Store settings that show on every page. */
const STORE_WIDE = ['name', 'address', 'currencyCode', 'pricesIncludeTax'];

/**
 * Live storefront pages are prerendered when a version is published. When the catalog or the store's settings change,
 * the workspace service renders the live version again (it coalesces bursts, one render at a time per store), and a
 * new store address is pointed at the live deployment at once.
 */
@Injectable()
export class DesignRenderTriggers implements OnApplicationBootstrap {
    private readonly logger = new Logger(DesignRenderTriggers.name);

    constructor(private eventBus: EventBus) {}

    onApplicationBootstrap() {
        const changed = (event: { ctx: RequestContext }) => void this.call('rerender', event.ctx.channel?.code);
        this.eventBus.ofType(ProductEvent).subscribe(changed);
        this.eventBus.ofType(ProductVariantEvent).subscribe(changed);
        this.eventBus.ofType(StockMovementEvent).subscribe(changed);
        this.eventBus.ofType(CollectionEvent).subscribe(changed);
        this.eventBus.ofType(CollectionModificationEvent).subscribe(changed);
        this.eventBus.ofType(StoreEvent).subscribe(async event => {
            if (event.type !== 'updated' || !Object.keys(event.changes).some(key => STORE_WIDE.includes(key))) return;
            if (event.changes.address) await this.call('routing', event.store.code);
            await this.call('rerender', event.store.code);
        });
    }

    private async call(route: 'rerender' | 'routing', store: string | undefined): Promise<void> {
        if (!store || store === DEFAULT_CHANNEL_CODE) return;
        await fetch(`${WORKSPACE_URL()}/internal/designs/${route}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
            body: JSON.stringify({ store }),
            signal: AbortSignal.timeout(10_000),
        })
            .then(response => {
                if (!response.ok) throw new Error(`the workspace service answered ${response.status}`);
            })
            .catch(error => this.logger.warn(`Asking for ${store}'s live pages (${route}) failed: ${String(error)}`));
    }
}
