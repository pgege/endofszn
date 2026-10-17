import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type DesignExperimentStatus = 'running' | 'stopped';

@Entity()
@Index(['channelId'], { unique: true, where: `"status" = 'running'` })
@Index(['channelId', 'createdAt'])
export class StoreDesignExperiment extends VendureEntity {
    constructor(input?: DeepPartial<StoreDesignExperiment>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @EntityId()
    controlRevisionId: ID;

    @EntityId()
    variantRevisionId: ID;

    @Column({ type: 'varchar', length: 8 })
    status: DesignExperimentStatus;

    @Column({ type: 'int' })
    visitorsNeeded: number;

    @Column({ type: 'timestamp' })
    startedAt: Date;

    @Column({ type: 'timestamp', nullable: true })
    stoppedAt: Date | null;

    @Column({ type: 'varchar', length: 12, nullable: true })
    outcome: 'variant' | 'control' | null;
}
