import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type CartMode = 'DRAWER' | 'PAGE' | 'BOTH';
export type CartAddBehaviour = 'OPEN_DRAWER' | 'NOTICE' | 'NOTHING';
export type CartAddOnSource = 'NONE' | 'COLLECTION' | 'RELATED' | 'CHOSEN';

export interface CartLink {
    label: string;
    url: string;
}

export interface FreeShippingThreshold {
    currencyCode: string;
    amount: number;
}

@Entity()
@Index(['channelId'], { unique: true })
export class StoreCartSettings extends VendureEntity {
    constructor(input?: DeepPartial<StoreCartSettings>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 8, default: 'BOTH' })
    mode: CartMode;

    @Column({ type: 'varchar', length: 12, default: 'OPEN_DRAWER' })
    onAdd: CartAddBehaviour;

    @Column({ type: 'simple-json', default: '[]' })
    freeShippingThresholds: FreeShippingThreshold[];

    @Column({ type: 'varchar', length: 12, default: 'NONE' })
    addOnSource: CartAddOnSource;

    @Column({ type: 'varchar', length: 40, nullable: true })
    addOnCollectionId: string | null;

    @Column({ type: 'simple-json', default: '[]' })
    addOnProductIds: string[];

    @Column({ type: 'int', default: 3 })
    addOnMax: number;

    @Column({ type: 'varchar', length: 60, default: 'Pairs well with' })
    addOnLabel: string;

    @Column({ default: true })
    wallets: boolean;

    @Column({ default: false })
    discountCode: boolean;

    @Column({ default: false })
    orderNotes: boolean;

    @Column({ type: 'varchar', length: 200, nullable: true })
    trustLine: string | null;

    @Column({ type: 'simple-json', default: '[]' })
    emptyCartLinks: CartLink[];
}
