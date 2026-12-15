import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    CollectionEvent,
    CollectionModificationEvent,
    Channel,
    CollectionService,
    EventBus,
    ID,
    Product,
    ProductEvent,
    ProductVariantEvent,
    ProcessContext,
    RequestContext,
    StockMovementEvent,
    TransactionalConnection,
} from '@vendure/core';
import { In } from 'typeorm';
import { StoreEvent } from '../../stores/store.events';
import { StudioDesignEvent } from '../studio.events';
import { StudioClient } from './studio-client';

type Urgency = 'soon' | 'hourly';

interface Batch {
    paths: Set<string>;
    removed: Set<string>;
    all: boolean;
}

const BATCH_MS = 2000;
// After the worker starts: long enough for the studio to be up when an environment comes up together.
const RESYNC_DELAY_MS = 60_000;
const MAX_PATHS = 500;
const STORE_WIDE = ['name', 'address', 'currencyCode', 'pricesIncludeTax'];

@Injectable()
export class StudioRenderTriggers implements OnApplicationBootstrap {
    private readonly logger = new Logger(StudioRenderTriggers.name);
    private readonly batches = new Map<string, Batch>();

    constructor(
        private eventBus: EventBus,
        private client: StudioClient,
        private collections: CollectionService,
        private connection: TransactionalConnection,
        private processContext: ProcessContext,
    ) {}

    onApplicationBootstrap() {
        const handle = <T>(work: (event: T) => Promise<void>) => (event: T) => void work(event).catch(error => this.logger.warn(`Asking the studio to render pages again failed: ${String(error)}`));
        this.eventBus.ofType(ProductEvent).subscribe(handle(event => this.product(event)));
        this.eventBus.ofType(ProductVariantEvent).subscribe(handle(event => this.variants(event.ctx, (Array.isArray(event.entity) ? event.entity : [event.entity]).map(variant => variant.productId), event.type === 'updated' ? 'hourly' : 'soon')));
        this.eventBus.ofType(StockMovementEvent).subscribe(handle(event => this.variants(event.ctx, event.stockMovements.map(movement => movement.productVariant?.productId).filter((id): id is ID => id != null), 'hourly')));
        this.eventBus.ofType(CollectionModificationEvent).subscribe(handle(async event => this.add(event.ctx, { paths: this.slugs(event.ctx, [event.collection]).map(slug => `/collections/${slug}`) }, 'soon')));
        this.eventBus.ofType(CollectionEvent).subscribe(handle(async event => this.add(event.ctx, { all: true }, 'soon')));
        this.eventBus.ofType(StoreEvent).subscribe(
            handle(async event => {
                if (event.type !== 'updated' || !Object.keys(event.changes).some(key => STORE_WIDE.includes(key))) return;
                if (event.changes.address) await this.client.syncRouting(event.store.code);
                this.add(event.ctx, { all: true }, 'soon');
            }),
        );
        if (this.processContext.isWorker) setTimeout(() => void this.resyncRouting(), RESYNC_DELAY_MS).unref();
    }

    /**
     * Rewrites every store's live routing at the edge. An environment brought up again (yarn aws:up) has a
     * new, empty CloudFront KeyValueStore while the studio's database still knows what each store has
     * live; the worker runs this once as it starts, one store at a time. Idempotent.
     */
    async resyncRouting(): Promise<void> {
        const stores = await this.connection.rawConnection.getRepository(Channel).find({ select: { code: true } });
        let synced = 0;
        for (const { code } of stores) {
            if (code === DEFAULT_CHANNEL_CODE) continue;
            try {
                await this.client.syncRouting(code);
                synced++;
            } catch (error) {
                this.logger.warn(`Syncing ${code}'s routing at the edge failed: ${String(error)}`);
            }
        }
        this.logger.log(`Synced the edge routing of ${synced} of ${stores.length - 1} stores`);
    }

    private async product(event: ProductEvent) {
        const product = await this.connection.getRepository(event.ctx, Product).findOne({ where: { id: event.product.id }, relations: { translations: true }, withDeleted: true });
        const slug = product ? this.slugs(event.ctx, [product])[0] : undefined;
        if (!slug) return;
        if (event.type === 'deleted') {
            this.add(event.ctx, { paths: ['/'], removed: [`/products/${slug}`] }, 'soon');
            return;
        }
        const collections = await this.collections.getCollectionsByProductId(event.ctx, event.product.id, true).catch(() => []);
        this.add(event.ctx, { paths: ['/', `/products/${slug}`, ...collections.map(collection => `/collections/${collection.slug}`)] }, 'soon');
    }

    private async variants(ctx: RequestContext, productIds: ID[], urgency: Urgency) {
        if (!productIds.length || this.storeOf(ctx) === null) return;
        const products = await this.connection.getRepository(ctx, Product).find({ where: { id: In([...new Set(productIds.map(String))]) }, relations: { translations: true } });
        this.add(ctx, { paths: this.slugs(ctx, products).map(slug => `/products/${slug}`) }, urgency);
    }

    private slugs(ctx: RequestContext, entities: Array<{ slug?: string; translations?: Array<{ languageCode: string; slug: string }> }>): string[] {
        return entities
            .map(entity => entity.slug ?? entity.translations?.find(translation => translation.languageCode === ctx.channel.defaultLanguageCode)?.slug ?? entity.translations?.[0]?.slug)
            .filter((slug): slug is string => !!slug);
    }

    private storeOf(ctx: RequestContext): string | null {
        return ctx.channel?.code && ctx.channel.code !== DEFAULT_CHANNEL_CODE ? ctx.channel.code : null;
    }

    private add(ctx: RequestContext, change: { paths?: string[]; removed?: string[]; all?: boolean }, urgency: Urgency) {
        const store = this.storeOf(ctx);
        if (!store) return;
        const key = `${store}\u0000${urgency}`;
        let batch = this.batches.get(key);
        if (!batch) {
            batch = { paths: new Set(), removed: new Set(), all: false };
            this.batches.set(key, batch);
            setTimeout(() => void this.flush(store, urgency, key), BATCH_MS).unref();
        }
        for (const path of change.paths ?? []) batch.paths.add(path);
        for (const path of change.removed ?? []) batch.removed.add(path);
        if (change.all) batch.all = true;
    }

    private async flush(store: string, urgency: Urgency, key: string) {
        const batch = this.batches.get(key);
        this.batches.delete(key);
        if (!batch) return;
        const all = batch.all || batch.paths.size > MAX_PATHS;
        await this.client
            .rerender(store, { paths: all ? [] : [...batch.paths], removed: [...batch.removed].slice(0, MAX_PATHS), all, urgency })
            .catch(error => this.logger.warn(`Asking the studio to render ${store}'s pages again failed: ${String(error)}`));
    }
}

