import type { DesignDocument } from '@endofszn/storefront-design';
import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type DesignRevisionSource = 'dashboard' | 'assistant' | 'system';

@Entity()
@Index(['channelId', 'number'], { unique: true })
export class StoreDesignRevision extends VendureEntity {
    constructor(input?: DeepPartial<StoreDesignRevision>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'int' })
    number: number;

    @Column({ type: 'simple-json' })
    document: DesignDocument;

    @Column({ type: 'simple-json', default: '[]' })
    changes: string[];

    @Column({ type: 'varchar', length: 200, nullable: true })
    note: string | null;

    @EntityId({ nullable: true })
    basedOnId: ID | null;

    @EntityId({ nullable: true })
    createdById: ID | null;

    @Column({ type: 'varchar', length: 200, nullable: true })
    author: string | null;

    @Column({ type: 'varchar', length: 12, default: 'dashboard' })
    source: DesignRevisionSource;
}
