import { Channel, DeepPartial, EntityId, ID, User, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';
import type { RememberedNode } from '../services/page-outline';

export type BrowserDevice = 'desktop' | 'phone';

/**
 * A browser an assistant (or a person) has open for research. The browser itself lives with the provider (AgentCore
 * keeps it between calls); this row says whose it is, where it is, and what the last outline showed, so any commerce
 * task can carry on with it.
 */
@Entity()
@Index(['channelId', 'closedAt'])
export class WebBrowserSession extends VendureEntity {
    constructor(input?: DeepPartial<WebBrowserSession>) {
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
    providerSessionId: string;

    @Column({ type: 'varchar', length: 255, nullable: true })
    endpoint: string | null;

    @Column({ type: 'varchar', length: 16 })
    device: BrowserDevice;

    @Column({ type: 'integer', default: 0 })
    tab: number;

    @Column({ type: 'text', default: '' })
    url: string;

    @Column('simple-json', { nullable: true })
    outline: RememberedNode[] | null;

    @Column({ type: 'timestamp' })
    lastUsedAt: Date;

    @Column({ type: 'timestamp', nullable: true })
    closedAt: Date | null;
}
