import { DeepPartial, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/** What a row's payload is built from, after the change commits: the builder's name and what it needs (an order id). */
export interface PendingBuild {
    builder: string;
    input: Record<string, string | number>;
}

/**
 * An event for the messaging service, written in the same transaction as the change it describes, so the two are
 * saved together or not at all. A job delivers it afterwards, retrying until messaging has it; `eventId` lets
 * messaging ignore a repeat.
 */
@Entity()
@Index(['deliveredAt', 'updatedAt'])
export class MessagingOutbox extends VendureEntity {
    constructor(input?: DeepPartial<MessagingOutbox>) {
        super(input);
    }

    @Index({ unique: true })
    @Column({ type: 'varchar', length: 200 })
    eventId: string;

    @Column({ type: 'varchar', length: 64 })
    type: string;

    /** The whole event as messaging's /internal/events takes it (its payload is null until a pending build runs). */
    @Column({ type: 'simple-json' })
    envelope: Record<string, unknown>;

    /**
     * Set when the payload is built by the delivery job rather than in the change's transaction (reading an order's
     * lines and links can fail, and must never undo the change). Cleared once built, so retries send the same payload.
     */
    @Column({ type: 'simple-json', nullable: true })
    pendingBuild: PendingBuild | null;

    @Column({ type: 'timestamp', nullable: true })
    deliveredAt: Date | null;

    /** Messaging refused the event as invalid: a producer bug that retrying won't fix, so the sweep leaves it. */
    @Column({ type: 'timestamp', nullable: true })
    refusedAt: Date | null;

    @Column({ type: 'int', default: 0 })
    attempts: number;

    @Column({ type: 'varchar', length: 500, nullable: true })
    lastError: string | null;
}
