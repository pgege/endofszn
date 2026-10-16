import { DeepPartial, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

@Entity()
@Index(['createdAt'])
export class StripeEvent extends VendureEntity {
    constructor(input?: DeepPartial<StripeEvent>) {
        super(input);
    }

    @Column({ type: 'varchar', length: 255, unique: true })
    eventId: string;

    @Column({ type: 'varchar', length: 120 })
    type: string;

    @Column({ type: 'varchar', length: 64, nullable: true })
    account: string | null;
}
