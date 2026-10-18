import { Channel, DeepPartial, EntityId, ID, Session, User, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type AssistantActor = 'merchant-assistant' | 'shopper-assistant' | 'builder-assistant';

@Entity()
@Index(['parentSessionId', 'conversation'])
export class AssistantSession extends VendureEntity {
    constructor(input?: DeepPartial<AssistantSession>) {
        super(input);
    }

    @ManyToOne(() => Session, { onDelete: 'CASCADE' })
    session: Session;

    @Index({ unique: true })
    @EntityId()
    sessionId: ID;

    @Column({ type: 'varchar', length: 32 })
    actor: AssistantActor;

    @Column({ type: 'varchar', nullable: true })
    runtime: string | null;

    @Column({ type: 'integer' })
    parentSessionId: number;

    @ManyToOne(() => User, { onDelete: 'CASCADE' })
    user: User;

    @EntityId()
    userId: ID;

    @Column()
    conversation: string;

    @Column({ type: 'varchar', length: 64, nullable: true })
    design: string | null;

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'timestamp' })
    expiresAt: Date;
}
