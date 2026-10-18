import { Injectable } from '@nestjs/common';
import { ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { LessThan } from 'typeorm';
import { storeChannelOf } from '../../checkout/services/store-checkout-settings.service';
import { STOREFRONT_EVENT_TYPES, StorefrontDevice, StorefrontEvent, StorefrontEventType, WebVitalMetric } from '../entities/storefront-event.entity';

export const FUNNEL_STEPS: Array<{ type: StorefrontEventType; label: string }> = [
    { type: 'page_view', label: 'Visited the store' },
    { type: 'product_view', label: 'Viewed a product' },
    { type: 'add_to_cart', label: 'Added to cart' },
    { type: 'checkout_started', label: 'Started checkout' },
    { type: 'payment_submitted', label: 'Submitted payment' },
    { type: 'order_placed', label: 'Placed an order' },
];

const VITAL_THRESHOLDS: Record<WebVitalMetric, { good: number; poor: number; max: number }> = {
    LCP: { good: 2500, poor: 4000, max: 120_000 },
    INP: { good: 200, poor: 500, max: 60_000 },
    CLS: { good: 0.1, poor: 0.25, max: 50 },
};

const CONSENT_COUNTRIES = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH'.split(' '));

export const RETENTION_DAYS = 90;
const MAX_EVENTS = 20;
const ID_PATTERN = /^[0-9a-f-]{36}$/i;

export interface StorefrontEventInput {
    type: string;
    visitorId: string;
    sessionId: string;
    path: string;
    device: string;
    productId?: ID | null;
    metric?: string | null;
    value?: number | null;
    experimentId?: ID | null;
    variant?: string | null;
    deploymentId?: string | null;
}

export interface Traffic {
    visitors: number;
    buyers: number;
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const clampDays = (days: number | null | undefined, fallback: number) => Math.min(Math.max(Math.round(days ?? fallback), 1), RETENTION_DAYS);

function ratingOf(metric: WebVitalMetric, p75: number): 'good' | 'needs-improvement' | 'poor' {
    const { good, poor } = VITAL_THRESHOLDS[metric];
    return p75 <= good ? 'good' : p75 <= poor ? 'needs-improvement' : 'poor';
}

function rowOf(channelId: ID, input: StorefrontEventInput): Partial<StorefrontEvent> {
    const type = input.type as StorefrontEventType;
    if (!STOREFRONT_EVENT_TYPES.includes(type)) throw new UserInputError(`Unknown event type ${input.type}`);
    if (!ID_PATTERN.test(input.visitorId) || !ID_PATTERN.test(input.sessionId)) throw new UserInputError('Visitor and session ids are random UUIDs');
    if (!input.path.startsWith('/')) throw new UserInputError('The path is a page on the store, starting with /');
    if (input.device !== 'mobile' && input.device !== 'desktop') throw new UserInputError('The device is mobile or desktop');
    const productId = input.productId != null ? Number(input.productId) : null;
    if (productId != null && !(Number.isInteger(productId) && productId > 0)) throw new UserInputError('The product id is a number');
    let metric: WebVitalMetric | null = null;
    let value: number | null = null;
    if (type === 'web_vital') {
        metric = input.metric as WebVitalMetric;
        value = input.value ?? null;
        if (!(metric in VITAL_THRESHOLDS) || value == null || !Number.isFinite(value) || value < 0 || value > VITAL_THRESHOLDS[metric].max) {
            throw new UserInputError('A web vital is LCP, INP or CLS with a value in range');
        }
    }
    const experimentId = input.experimentId != null ? Number(input.experimentId) : null;
    const variant = input.variant === 'a' || input.variant === 'b' ? input.variant : null;
    if ((experimentId == null) !== (variant == null) || (experimentId != null && !Number.isInteger(experimentId))) {
        throw new UserInputError('An experiment needs both its id and the variant a or b');
    }
    return {
        channelId,
        type,
        visitorId: input.visitorId.toLowerCase(),
        sessionId: input.sessionId.toLowerCase(),
        path: input.path.split(/[?#]/)[0].slice(0, 300),
        device: input.device as StorefrontDevice,
        productId,
        metric,
        value,
        experimentId,
        variant,
        deploymentId: input.deploymentId && ID_PATTERN.test(input.deploymentId) ? input.deploymentId.toLowerCase() : null,
    };
}

@Injectable()
export class StorefrontAnalyticsService {
    constructor(private connection: TransactionalConnection) {}

    consentRequired(country: string | undefined): boolean {
        return !country || CONSENT_COUNTRIES.has(country.trim().toUpperCase());
    }

    async record(ctx: RequestContext, events: StorefrontEventInput[]): Promise<boolean> {
        const channel = storeChannelOf(ctx);
        if (events.length > MAX_EVENTS) throw new UserInputError(`Send at most ${MAX_EVENTS} events at a time`);
        const rows = events.map(event => rowOf(channel.id, event));
        if (rows.length) await this.connection.getRepository(ctx, StorefrontEvent).insert(rows);
        return true;
    }

    async funnel(ctx: RequestContext, days?: number | null) {
        const channel = storeChannelOf(ctx);
        const period = clampDays(days, 30);
        const rows: Array<{ type: StorefrontEventType; visitors: string }> = await this.connection
            .getRepository(ctx, StorefrontEvent)
            .createQueryBuilder('event')
            .select('event.type', 'type')
            .addSelect('COUNT(DISTINCT event.visitorId)', 'visitors')
            .where('event.channelId = :channelId', { channelId: channel.id })
            .andWhere('event.type IN (:...types)', {
                types: FUNNEL_STEPS.map(step => step.type),
            })
            .andWhere('event.createdAt >= :since', { since: daysAgo(period) })
            .groupBy('event.type')
            .getRawMany();
        const counts = new Map(rows.map(row => [row.type, Number(row.visitors)]));
        const steps = FUNNEL_STEPS.map((step, index) => {
            const visitors = counts.get(step.type) ?? 0;
            const previous = index ? (counts.get(FUNNEL_STEPS[index - 1].type) ?? 0) : 0;
            return {
                ...step,
                visitors,
                fromPrevious: index && previous ? Math.min(visitors / previous, 1) : null,
            };
        });
        const visitors = counts.get('page_view') ?? 0;
        return {
            days: period,
            visitors,
            conversionRate: visitors ? (counts.get('order_placed') ?? 0) / visitors : null,
            steps,
        };
    }

    async webVitals(ctx: RequestContext, days?: number | null) {
        const channel = storeChannelOf(ctx);
        const rows: Array<{
            metric: WebVitalMetric;
            device: StorefrontDevice;
            p75: string;
            samples: string;
        }> = await this.connection
            .getRepository(ctx, StorefrontEvent)
            .createQueryBuilder('event')
            .select('event.metric', 'metric')
            .addSelect('event.device', 'device')
            .addSelect('percentile_cont(0.75) WITHIN GROUP (ORDER BY event.value)', 'p75')
            .addSelect('COUNT(*)', 'samples')
            .where('event.channelId = :channelId', { channelId: channel.id })
            .andWhere("event.type = 'web_vital'")
            .andWhere('event.createdAt >= :since', {
                since: daysAgo(clampDays(days, 28)),
            })
            .groupBy('event.metric')
            .addGroupBy('event.device')
            .orderBy('event.metric')
            .addOrderBy('event.device')
            .getRawMany();
        return rows.map(row => {
            const p75 = Number(row.p75);
            return {
                metric: row.metric,
                device: row.device,
                p75,
                samples: Number(row.samples),
                rating: ratingOf(row.metric, p75),
            };
        });
    }

    async traffic(ctx: RequestContext, channelId: ID, days: number, experimentId?: ID, variant?: 'a' | 'b'): Promise<Traffic> {
        const query = this.connection
            .getRepository(ctx, StorefrontEvent)
            .createQueryBuilder('event')
            .select("COUNT(DISTINCT CASE WHEN event.type = 'page_view' THEN event.visitorId END)", 'visitors')
            .addSelect("COUNT(DISTINCT CASE WHEN event.type = 'order_placed' THEN event.visitorId END)", 'buyers')
            .where('event.channelId = :channelId', { channelId })
            .andWhere('event.createdAt >= :since', { since: daysAgo(days) });
        if (experimentId != null) query.andWhere('event.experimentId = :experimentId AND event.variant = :variant', { experimentId, variant });
        const row = await query.getRawOne<{ visitors: string; buyers: string }>();
        return {
            visitors: Number(row?.visitors ?? 0),
            buyers: Number(row?.buyers ?? 0),
        };
    }

    async removeOld(): Promise<{ removed: number }> {
        const result = await this.connection.rawConnection.getRepository(StorefrontEvent).delete({ createdAt: LessThan(daysAgo(RETENTION_DAYS)) });
        return { removed: result.affected ?? 0 };
    }
}
