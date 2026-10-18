import type { PreviewGrant } from '@endofszn/studio-contract';
import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { EventBus, Logger, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { StudioDesignContent } from '../entities/studio-design-content.entity';
import { StudioDesignContentRevision } from '../entities/studio-design-content-revision.entity';
import { StudioDesignEvent } from '../studio.events';
import { StudioAccessService } from './studio-access.service';
import { StudioClient } from './studio-client';

const MAX_BYTES = 256 * 1024;
const ASSISTANT_STRATEGY = 'endofszn-assistant';

const isRecord = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A studio design's content: the words, pictures and links merchants change without the builder, declared by the
 * design in app/content.ts. Each design has a draft, which its previews show, and a published copy, which the live
 * site renders; every saved draft is kept as a revision.
 */
@Injectable()
export class DesignContentService implements OnApplicationBootstrap {
    constructor(
        private connection: TransactionalConnection,
        private access: StudioAccessService,
        private client: StudioClient,
        private eventBus: EventBus,
    ) {}

    onApplicationBootstrap() {
        this.eventBus.ofType(StudioDesignEvent).subscribe(event => {
            if (event.action !== 'content-saved') return;
            void this.pushToPreviews(event).catch(error => Logger.warn(`Updating the previews of ${event.design.id} failed: ${String(error)}`, 'DesignContent'));
        });
    }

    async view(ctx: RequestContext, designId: string, take = 10) {
        this.access.assertView(ctx);
        await this.access.design(ctx, designId);
        const row = await this.row(ctx, designId);
        const revisions = row
            ? await this.connection
                  .getRepository(ctx, StudioDesignContentRevision)
                  .find({ where: { contentId: row.id }, order: { number: 'DESC' }, take: Math.min(Math.max(take, 0), 50) })
            : [];
        const names = new Map<string, string>();
        for (const revision of revisions) {
            if (revision.authorUserId != null && !names.has(String(revision.authorUserId))) names.set(String(revision.authorUserId), (await this.access.personName(revision.authorUserId)).name);
        }
        return {
            design: designId,
            draft: row?.draft ?? {},
            draftRevision: row?.draftRevision ?? 0,
            published: row?.published ?? null,
            publishedRevision: row?.publishedRevision ?? null,
            publishedAt: row?.publishedAt ?? null,
            revisions: revisions.map(revision => ({
                number: revision.number,
                values: revision.values,
                message: revision.message,
                author: revision.authorUserId != null ? (names.get(String(revision.authorUserId)) ?? null) : null,
                source: revision.source,
                createdAt: revision.createdAt,
            })),
        };
    }

    async update(ctx: RequestContext, designId: string, values: unknown, baseRevision?: number | null, message?: string | null) {
        const store = this.access.assertEdit(ctx);
        const design = await this.access.design(ctx, designId);
        if (!isRecord(values)) throw new UserInputError('Content is an object of groups, as app/content.ts declares it');
        if (Buffer.byteLength(JSON.stringify(values)) > MAX_BYTES) throw new UserInputError('Content can be up to 256 KB; put long text in pages or products instead');
        await this.connection
            .getRepository(ctx, StudioDesignContent)
            .createQueryBuilder()
            .insert()
            .values({ channelId: store.id, design: designId, draft: {}, draftRevision: 0, published: null, publishedRevision: null, publishedAt: null })
            .orIgnore()
            .execute();
        const row = (await this.row(ctx, designId, true))!;
        if (baseRevision != null && baseRevision !== row.draftRevision) {
            throw new UserInputError(`The content changed since revision ${baseRevision} (it is now revision ${row.draftRevision}). Reload it and make your change again.`);
        }
        row.draft = values;
        row.draftRevision += 1;
        await this.connection.getRepository(ctx, StudioDesignContent).save(row);
        await this.connection.getRepository(ctx, StudioDesignContentRevision).save(
            new StudioDesignContentRevision({
                contentId: row.id,
                number: row.draftRevision,
                values,
                message: message?.trim().slice(0, 300) || null,
                authorUserId: ctx.activeUserId ?? null,
                source: ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY ? 'assistant' : 'dashboard',
            }),
        );
        await this.eventBus.publish(new StudioDesignEvent(ctx, ctx.channel, 'content-saved', { id: design.id, name: design.name }, { revision: row.draftRevision, message: message ?? null }));
        return this.view(ctx, designId);
    }

    async publish(ctx: RequestContext, designId: string) {
        this.access.assertEdit(ctx);
        const design = await this.access.design(ctx, designId);
        const row = await this.row(ctx, designId, true);
        if (!row || row.draftRevision === 0) throw new UserInputError('There is no content to publish yet: the design shows its starting content');
        if (row.publishedRevision === row.draftRevision) return this.view(ctx, designId);
        row.published = row.draft;
        row.publishedRevision = row.draftRevision;
        row.publishedAt = new Date();
        await this.connection.getRepository(ctx, StudioDesignContent).save(row);
        await this.eventBus.publish(new StudioDesignEvent(ctx, ctx.channel, 'content-published', { id: design.id, name: design.name }, { revision: row.draftRevision }));
        return this.view(ctx, designId);
    }

    async forShop(ctx: RequestContext, designId: string, grant: PreviewGrant | null): Promise<Record<string, unknown> | null> {
        if (!/^[0-9a-f-]{36}$/.test(designId)) return null;
        const row = await this.row(ctx, designId);
        if (!row) return null;
        return grant && grant.design === designId && grant.store === ctx.channel.code ? row.draft : row.published;
    }

    private row(ctx: RequestContext, designId: string, lock = false) {
        const query = this.connection
            .getRepository(ctx, StudioDesignContent)
            .createQueryBuilder('content')
            .where('content.channelId = :channelId AND content.design = :design', { channelId: ctx.channelId, design: designId });
        if (lock) query.setLock('pessimistic_write');
        return query.getOne();
    }

    private async pushToPreviews(event: StudioDesignEvent) {
        const row = await this.connection.rawConnection.getRepository(StudioDesignContent).findOne({ where: { channelId: event.store.id, design: event.design.id } });
        if (row) await this.client.previewContent(event.store.code, event.design.id, row.draft);
    }
}
