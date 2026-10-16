import { Channel, DeepPartial, EntityId, ID, User, VendureEntity } from '@vendure/core';
import { Column, Entity, ManyToOne } from 'typeorm';

export type PlatformFeeMode = 'default' | 'off' | 'custom';

export const PLATFORM_FEE_DEFAULT_KEY = 'platform';

export function storeFeeKey(channelId: ID): string {
    return `store:${String(channelId)}`;
}

@Entity()
export class PlatformFee extends VendureEntity {
    constructor(input?: DeepPartial<PlatformFee>) {
        super(input);
    }

    @Column({ type: 'varchar', length: 40, unique: true })
    key: string;

    @ManyToOne(() => Channel, { nullable: true, onDelete: 'CASCADE' })
    channel: Channel | null;

    @EntityId({ nullable: true })
    channelId: ID | null;

    @Column({ type: 'varchar', length: 8 })
    mode: PlatformFeeMode;

    @Column({ type: 'int', default: 0 })
    percentBps: number;

    @Column({ type: 'int', default: 0 })
    fixedMinor: number;

    @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
    updatedBy: User | null;

    @EntityId({ nullable: true })
    updatedById: ID | null;
}
