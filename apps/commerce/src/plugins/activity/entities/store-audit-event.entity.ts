import { DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

export type ActivitySource = 'dashboard' | 'assistant' | 'system';

@Entity()
@Index(['channelId', 'createdAt'])
export class StoreAuditEvent extends VendureEntity {
    constructor(input?: DeepPartial<StoreAuditEvent>) {
        super(input);
    }

    @Column({ type: 'integer' })
    channelId: ID;

    @Column({ type: 'varchar', length: 16 })
    source: ActivitySource;

    @Column({ type: 'integer', nullable: true })
    actorUserId: ID | null;

    @Column({ type: 'varchar', nullable: true })
    actorName: string | null;

    @Column({ type: 'varchar', length: 32, nullable: true })
    assistant: string | null;

    @Column({ type: 'integer', nullable: true })
    approvalId: ID | null;

    @Column({ type: 'varchar', length: 8, nullable: true })
    approvalScope: string | null;

    @Column({ type: 'varchar', nullable: true })
    approvalLabel: string | null;

    @Column({ type: 'timestamp', nullable: true })
    approvalExpiresAt: Date | null;

    @Column({ type: 'varchar', length: 32 })
    action: string;

    @Column({ type: 'varchar', length: 64 })
    entity: string;

    @Column({ type: 'varchar', nullable: true })
    entityId: string | null;

    @Column({ type: 'text' })
    summary: string;

    @Column('simple-json', { nullable: true })
    changes: Record<string, { before: any; after: any }> | null;

    @Column({ type: 'varchar', length: 128, nullable: true })
    requestId: string | null;

    @Column({ type: 'varchar', length: 128, nullable: true })
    runId: string | null;

    @Column({ type: 'varchar', length: 128, nullable: true })
    turnId: string | null;

    @Column({ type: 'varchar', length: 128, nullable: true })
    toolCallId: string | null;
}
