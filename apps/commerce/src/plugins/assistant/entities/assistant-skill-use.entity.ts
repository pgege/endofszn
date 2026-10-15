import { DeepPartial, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';
import { AssistantActor } from './assistant-session.entity';

@Entity()
@Index(['turnId'])
@Index(['runId'])
@Index(['createdAt'])
export class AssistantSkillUse extends VendureEntity {
    constructor(input?: DeepPartial<AssistantSkillUse>) {
        super(input);
    }

    @Column({ type: 'varchar', length: 128, nullable: true })
    turnId: string | null;

    @Column({ type: 'varchar', length: 128, nullable: true })
    runId: string | null;

    @Column({ type: 'varchar', length: 100 })
    skill: string;

    @Column({ type: 'varchar', length: 200 })
    title: string;

    @Column({ type: 'varchar', length: 32 })
    actor: AssistantActor;

    @Column({ type: 'integer' })
    userId: number;

    @Column({ type: 'integer' })
    channelId: number;

    @Column()
    conversation: string;
}
