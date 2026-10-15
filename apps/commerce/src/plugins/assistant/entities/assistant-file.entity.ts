import { Channel, DeepPartial, EntityId, ID, User, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

@Entity()
@Index(['userId', 'createdAt'])
export class AssistantFile extends VendureEntity {
    constructor(input?: DeepPartial<AssistantFile>) {
        super(input);
    }

    @Column()
    conversation: string;

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @ManyToOne(() => User, { onDelete: 'CASCADE' })
    user: User;

    @EntityId()
    userId: ID;

    @Column()
    name: string;

    @Column({ type: 'varchar', length: 128 })
    mimeType: string;

    @Column({ type: 'integer' })
    size: number;

    @Index({ unique: true })
    @Column()
    storageKey: string;
}
