import { Channel, DeepPartial, EntityId, ID, User, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

/**
 * A chat's files sandbox: one per chat while it's in use (closed after 15 idle minutes or an hour), holding the chat's
 * files under files/. `synced` maps the chat files already copied in to their names there.
 */
@Entity()
@Index(['channelId', 'closedAt'])
@Index(['conversation', 'closedAt'])
export class FilesSession extends VendureEntity {
    constructor(input?: DeepPartial<FilesSession>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @ManyToOne(() => User, { onDelete: 'CASCADE' })
    user: User;

    @EntityId()
    userId: ID;

    @Column()
    conversation: string;

    @Column({ type: 'varchar', length: 32 })
    provider: string;

    @Column({ type: 'varchar', length: 255 })
    sandboxId: string;

    @Column('simple-json')
    synced: Record<string, string>;

    @Column({ type: 'timestamp' })
    lastUsedAt: Date;

    @Column({ type: 'timestamp', nullable: true })
    closedAt: Date | null;
}
