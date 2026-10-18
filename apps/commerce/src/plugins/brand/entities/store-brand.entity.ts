import { Asset, Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

@Entity()
@Index(['channelId'], { unique: true })
export class StoreBrand extends VendureEntity {
    constructor(input?: DeepPartial<StoreBrand>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @ManyToOne(() => Asset, { onDelete: 'SET NULL', nullable: true })
    logo: Asset | null;

    @EntityId({ nullable: true })
    logoId: ID | null;

    @Column({ type: 'varchar', length: 7, nullable: true })
    primary: string | null;

    @Column({ type: 'varchar', length: 7, nullable: true })
    accent: string | null;

    @Column({ type: 'varchar', length: 16, nullable: true })
    headingFont: string | null;

    @Column({ type: 'varchar', length: 16, nullable: true })
    bodyFont: string | null;

    @Column({ type: 'varchar', length: 4, nullable: true })
    radius: string | null;
}
