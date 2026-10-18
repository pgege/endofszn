import { DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

@Entity()
@Index(['channelId', 'design'], { unique: true })
export class StudioDesignContent extends VendureEntity {
    constructor(input?: DeepPartial<StudioDesignContent>) {
        super(input);
    }

    @Column({ type: 'integer' })
    channelId: ID;

    @Column({ type: 'varchar', length: 64 })
    design: string;

    @Column('simple-json')
    draft: Record<string, any>;

    @Column({ type: 'integer', default: 0 })
    draftRevision: number;

    @Column('simple-json', { nullable: true })
    published: Record<string, any> | null;

    @Column({ type: 'integer', nullable: true })
    publishedRevision: number | null;

    @Column({ type: 'timestamp', nullable: true })
    publishedAt: Date | null;
}
