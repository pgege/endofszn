import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type CapabilityStatus = 'active' | 'pending' | 'rejected' | 'restricted' | 'unsupported';

@Entity()
@Index(['channelId'], { unique: true })
export class StorePaymentAccount extends VendureEntity {
    constructor(input?: DeepPartial<StorePaymentAccount>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 64, unique: true })
    stripeAccountId: string;

    @Column({ type: 'varchar', length: 16, default: 'pending' })
    cardPayments: CapabilityStatus;

    @Column({ type: 'varchar', length: 16, default: 'pending' })
    payouts: CapabilityStatus;

    @Column({ type: 'int', default: 0 })
    requirementsDue: number;

    @Column({ type: 'timestamp', nullable: true })
    syncedAt: Date | null;
}
