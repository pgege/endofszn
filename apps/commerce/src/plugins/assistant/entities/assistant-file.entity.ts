import { Channel, DeepPartial, EntityId, ID, User, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type AssistantFileOrigin = 'upload' | 'screenshot' | 'made';

export interface PictureMade {
    job: string;
    prompt?: string;
    find?: string;
    aspectRatio?: string;
    provider: string;
    label: string;
    model: string;
    costCents: number;
    source?: { assetId?: string; fileId?: string; name: string };
}

@Entity()
@Index(['userId', 'createdAt'])
@Index(['channelId', 'origin', 'createdAt'])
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

    @Column({ type: 'varchar', length: 16, default: 'upload' })
    origin: AssistantFileOrigin;

    @Column('simple-json', { nullable: true })
    madeWith: PictureMade | null;
}
