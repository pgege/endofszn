import { Channel, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

/** One files_run command, counted for the store's daily limit across every commerce task. */
@Entity()
@Index(['channelId', 'createdAt'])
export class FilesRun extends VendureEntity {
    constructor(input?: DeepPartial<FilesRun>) {
        super(input);
    }

    @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
    channel: Channel;

    @EntityId()
    channelId: ID;

    @Column({ type: 'integer' })
    exitCode: number;

    @Column({ type: 'integer' })
    ms: number;
}
