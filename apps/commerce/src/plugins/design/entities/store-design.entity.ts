import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

@Entity()
@Index(['channelId'], { unique: true })
export class StoreDesign extends VendureEntity {
    constructor(input?: DeepPartial<StoreDesign>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'int', default: 0 })
    revisionCount: number;

    @EntityId({ nullable: true })
    draftRevisionId: ID | null;

    @EntityId({ nullable: true })
    publishedRevisionId: ID | null;

    @Column({ type: 'timestamp', nullable: true })
    publishedAt: Date | null;

    @EntityId({ nullable: true })
    scheduledRevisionId: ID | null;

    @Column({ type: 'timestamp', nullable: true })
    scheduledAt: Date | null;
}
