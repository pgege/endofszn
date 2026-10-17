import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type CheckoutFieldMode = 'HIDDEN' | 'OPTIONAL' | 'REQUIRED';
export type DiscountCodeField = 'OPEN' | 'COLLAPSED' | 'HIDDEN';
export type PaymentFormLayout = 'TABS' | 'ACCORDION';

@Entity()
@Index(['channelId'], { unique: true })
export class StoreCheckoutSettings extends VendureEntity {
    constructor(input?: DeepPartial<StoreCheckoutSettings>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 8, default: 'OPTIONAL' })
    phone: CheckoutFieldMode;

    @Column({ type: 'varchar', length: 8, default: 'HIDDEN' })
    company: CheckoutFieldMode;

    @Column({ default: true })
    marketingOptIn: boolean;

    @Column({ type: 'varchar', length: 120, default: 'Email me news and offers' })
    marketingOptInLabel: string;

    @Column({ default: true })
    wallets: boolean;

    @Column({ type: 'varchar', length: 10, default: 'TABS' })
    paymentLayout: PaymentFormLayout;

    @Column({ type: 'varchar', length: 10, default: 'COLLAPSED' })
    discountCode: DiscountCodeField;

    @Column({ default: false })
    orderNotes: boolean;

    @Column({ type: 'varchar', length: 500, nullable: true })
    refundPolicyUrl: string | null;

    @Column({ type: 'varchar', length: 500, nullable: true })
    privacyPolicyUrl: string | null;

    @Column({ type: 'varchar', length: 500, nullable: true })
    termsUrl: string | null;

    @Column({ type: 'varchar', length: 500, nullable: true })
    shippingPolicyUrl: string | null;

    @Column({ type: 'varchar', length: 200, nullable: true })
    supportEmail: string | null;

    @Column({ type: 'varchar', length: 40, nullable: true })
    supportPhone: string | null;

    @Column({ type: 'varchar', length: 500, nullable: true })
    thankYouMessage: string | null;
}
