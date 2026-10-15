import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

@Entity()
@Index(['channelId'], { unique: true, where: '"primary"' })
export class StoreDomain extends VendureEntity {
    constructor(input?: DeepPartial<StoreDomain>) {
        super(input);
    }

    @Index({ unique: true })
    @Column()
    hostname: string;

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ default: false })
    primary: boolean;

    @Column({ type: 'timestamp', nullable: true })
    redirectUntil: Date | null;
}
