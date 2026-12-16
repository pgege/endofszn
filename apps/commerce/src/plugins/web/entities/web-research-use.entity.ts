import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

export type WebResearchKind = 'search' | 'page';

/** One web search or page opened, counted for the store's daily limits across every commerce task. */
@Entity()
@Index(['channelId', 'kind', 'createdAt'])
export class WebResearchUse extends VendureEntity {
    constructor(input?: DeepPartial<WebResearchUse>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 16 })
    kind: WebResearchKind;
}
