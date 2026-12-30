import { DeepPartial, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/**
 * An event for the messaging service, written in the same transaction as the change it describes, so the two are
 * saved together or not at all. A job delivers it afterwards, retrying until messaging has it; `eventId` lets
 * messaging ignore a repeat.
 */
@Entity()
@Index(['deliveredAt', 'createdAt'])
export class MessagingOutbox extends VendureEntity {
    constructor(input?: DeepPartial<MessagingOutbox>) {
        super(input);
    }

    @Index({ unique: true })
    @Column({ type: 'varchar', length: 200 })
    eventId: string;

    @Column({ type: 'varchar', length: 64 })
    type: string;

    /** The whole event as messaging's /internal/events takes it. */
    @Column({ type: 'simple-json' })
    envelope: Record<string, unknown>;

    @Column({ type: 'timestamp', nullable: true })
    deliveredAt: Date | null;

    @Column({ type: 'int', default: 0 })
    attempts: number;

    @Column({ type: 'varchar', length: 500, nullable: true })
    lastError: string | null;
}
