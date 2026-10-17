import type { DesignFinding } from '@endofszn/storefront-design';
import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type DesignReviewSource = 'weekly' | 'on-demand';

@Entity()
@Index(['channelId', 'createdAt'])
export class StoreDesignReview extends VendureEntity {
    constructor(input?: DeepPartial<StoreDesignReview>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'int', nullable: true })
    revisionNumber: number | null;

    @Column({ type: 'varchar', length: 500 })
    url: string;

    @Column({ type: 'varchar', length: 400 })
    summary: string;

    @Column({ type: 'simple-json' })
    findings: DesignFinding[];

    @Column({ type: 'varchar', length: 12 })
    source: DesignReviewSource;
}
