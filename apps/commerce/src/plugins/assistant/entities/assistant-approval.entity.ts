import { Channel, DeepPartial, EntityId, ID, User, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';
import { ApprovalScope } from '../approval-policy';

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'skipped' | 'expired';

@Entity()
@Index(['userId', 'conversation', 'status'])
export class AssistantApproval extends VendureEntity {
    constructor(input?: DeepPartial<AssistantApproval>) {
        super(input);
    }

    @Index({ unique: true })
    @Column({ type: 'varchar', length: 64 })
    request: string;

    @Column({ type: 'varchar', length: 16 })
    status: ApprovalStatus;

    @ManyToOne(() => User, { onDelete: 'CASCADE' })
    user: User;

    @EntityId()
    userId: ID;

    @Column()
    conversation: string;

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 8 })
    api: 'admin' | 'shop';

    @Column()
    subjectKey: string;

    @Column()
    subjectLabel: string;

    @Column('simple-json')
    scopes: ApprovalScope[];

    @Column()
    mutation: string;

    @Column({ type: 'varchar', length: 64 })
    callHash: string;

    @Column({ type: 'text' })
    document: string;

    @Column('simple-json', { nullable: true })
    variables: Record<string, any> | null;

    @Column({ type: 'varchar', length: 8, nullable: true })
    scope: ApprovalScope | null;

    @Column({ type: 'varchar', length: 64, nullable: true })
    approvedCallHash: string | null;

    @Column({ type: 'text', nullable: true })
    reason: string | null;

    @Column({ type: 'timestamp', nullable: true })
    decidedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    expiresAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    usedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    revokedAt: Date | null;
}
