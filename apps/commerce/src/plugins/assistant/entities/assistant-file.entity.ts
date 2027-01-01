import { Channel, DeepPartial, EntityId, ID, User, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

/** upload: attached by the person; screenshot: kept from a tool; made: a picture made or edited; output: added from the agent's computer (eos files add). */
export type AssistantFileOrigin = 'upload' | 'screenshot' | 'made' | 'output';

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
@Index('IDX_assistant_file_conversation', ['conversation'])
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

    /** uploading until the browser's upload is completed; files made by commerce are ready at once. */
    @Column({ type: 'varchar', length: 16, default: 'ready' })
    status: 'uploading' | 'ready';

    /** The storage's multipart upload, while uploading. */
    @Column({ type: 'varchar', length: 1024, nullable: true })
    uploadId: string | null;

    @Column('simple-json', { nullable: true })
    madeWith: PictureMade | null;

    /** The store picture (Asset) this file became, so adding it again reuses that picture instead of copying it. */
    @EntityId({ nullable: true })
    assetId: ID | null;

    /**
     * The chat message the person attached it with (its id and first words), recorded when that message's turn starts;
     * null for files the assistant made, and until the message is sent.
     */
    @Column({ type: 'varchar', length: 128, nullable: true })
    messageId: string | null;

    @Column({ type: 'varchar', length: 200, nullable: true })
    messageText: string | null;
}
