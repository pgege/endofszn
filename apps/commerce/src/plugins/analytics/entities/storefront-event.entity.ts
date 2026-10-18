import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export const STOREFRONT_EVENT_TYPES = [
    'page_view',
    'product_view',
    'add_to_cart',
    'checkout_started',
    'payment_submitted',
    'order_placed',
    'web_vital',
] as const;
export type StorefrontEventType = (typeof STOREFRONT_EVENT_TYPES)[number];
export type StorefrontDevice = 'mobile' | 'desktop';
export type WebVitalMetric = 'LCP' | 'INP' | 'CLS';

@Entity()
@Index(['channelId', 'type', 'createdAt'])
@Index(['createdAt'])
export class StorefrontEvent extends VendureEntity {
    constructor(input?: DeepPartial<StorefrontEvent>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 24 })
    type: StorefrontEventType;

    @Column({ type: 'varchar', length: 36 })
    visitorId: string;

    @Column({ type: 'varchar', length: 36 })
    sessionId: string;

    @Column({ type: 'varchar', length: 300 })
    path: string;

    @Column({ type: 'varchar', length: 8 })
    device: StorefrontDevice;

    @Column({ type: 'int', nullable: true })
    productId: number | null;

    @Column({ type: 'varchar', length: 4, nullable: true })
    metric: WebVitalMetric | null;

    @Column({ type: 'double precision', nullable: true })
    value: number | null;

    @Column({ type: 'int', nullable: true })
    experimentId: number | null;

    @Column({ type: 'varchar', length: 1, nullable: true })
    variant: 'a' | 'b' | null;

    @Column({ type: 'varchar', length: 36, nullable: true })
    deploymentId: string | null;
}
