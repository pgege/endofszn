import { DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

@Entity()
@Index(['contentId', 'number'], { unique: true })
export class StudioDesignContentRevision extends VendureEntity {
    constructor(input?: DeepPartial<StudioDesignContentRevision>) {
        super(input);
    }

    @Column({ type: 'integer' })
    contentId: ID;

    @Column({ type: 'integer' })
    number: number;

    @Column('simple-json')
    values: Record<string, any>;

    @Column({ type: 'varchar', length: 300, nullable: true })
    message: string | null;

    @Column({ type: 'integer', nullable: true })
    authorUserId: ID | null;

    @Column({ type: 'varchar', length: 16 })
    source: 'dashboard' | 'assistant' | 'system';
}
