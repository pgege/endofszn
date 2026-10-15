import { Channel, DeepPartial, EntityId, ID, User, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type StoreMemberRole = 'OWNER' | 'STAFF';

@Entity()
@Index(['channelId', 'emailAddress'], { unique: true, where: '"acceptedAt" IS NULL AND "revokedAt" IS NULL' })
@Index(['emailAddress'])
export class StoreInvitation extends VendureEntity {
    constructor(input?: DeepPartial<StoreInvitation>) {
        super(input);
    }

    @Column()
    emailAddress: string;

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 16 })
    role: StoreMemberRole;

    @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
    invitedBy: User | null;

    @EntityId({ nullable: true })
    invitedById: ID | null;

    @Column({ type: 'timestamp' })
    expiresAt: Date;

    @Column({ type: 'timestamp', nullable: true })
    revokedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    acceptedAt: Date | null;

    @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
    acceptedBy: User | null;

    @EntityId({ nullable: true })
    acceptedById: ID | null;
}
