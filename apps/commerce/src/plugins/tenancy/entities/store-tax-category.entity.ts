import { Channel, DeepPartial, EntityId, ID, TaxCategory, VendureEntity } from '@vendure/core';
import { Entity, Index, ManyToOne } from 'typeorm';

@Entity()
export class StoreTaxCategory extends VendureEntity {
    constructor(input?: DeepPartial<StoreTaxCategory>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @Index({ unique: true })
    @EntityId()
    channelId: ID;

    @ManyToOne(() => TaxCategory, { onDelete: 'CASCADE' })
    taxCategory: TaxCategory;

    @Index({ unique: true })
    @EntityId()
    taxCategoryId: ID;
}
