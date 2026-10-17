import {
    DEFAULT_DESIGN,
    DesignDocument,
    designChanges,
    designJsonSchema,
    designRefs,
    FONT_STACKS,
    parseDesign,
    sectionJsonSchemas,
} from '@endofszn/storefront-design';
import { Injectable } from '@nestjs/common';
import {
    Administrator,
    Asset,
    AssetService,
    Channel,
    CollectionService,
    EventBus,
    ID,
    idsAreEqual,
    ProductService,
    RequestContext,
    RequestContextService,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { LessThanOrEqual, Not, IsNull } from 'typeorm';
import { storeChannelOf } from '../../checkout/services/store-checkout-settings.service';
import { StoreDomain } from '../../stores/entities/store-domain.entity';
import { addressOf, storefrontUrlFor } from '../../stores/services/store-domain.service';
import { StoreDesignAction, StoreDesignEvent } from '../design.events';
import { StoreDesign } from '../entities/store-design.entity';
import { StoreDesignExperiment } from '../entities/store-design-experiment.entity';
import { DesignRevisionSource, StoreDesignRevision } from '../entities/store-design-revision.entity';
import { VISITOR_ID, variantOf } from './experiment-maths';

const ASSISTANT_STRATEGY = 'endofszn-assistant';
const PREVIEW_DAYS = 7;

export interface StoreDesignView {
    document: DesignDocument;
    draft: StoreDesignRevision | null;
    published: StoreDesignRevision | null;
    publishedAt: Date | null;
    scheduled: StoreDesignRevision | null;
    scheduledAt: Date | null;
}

export interface StorefrontDesignView {
    revisionId: ID;
    number: number;
    preview: boolean;
    document: DesignDocument;
    assets: Asset[];
    experiment: { id: ID; variant: 'a' | 'b' } | null;
}

export interface UpdateDesignDraftInput {
    document: unknown;
    baseRevisionId?: ID | null;
    note?: string | null;
}

@Injectable()
export class StoreDesignService {
    private readonly key = createHmac('sha256', process.env.VENDURE_COOKIE_SECRET ?? 'endofszn-local-cookie-secret')
        .update('endofszn-design-preview')
        .digest();

    constructor(
        private connection: TransactionalConnection,
        private eventBus: EventBus,
        private assets: AssetService,
        private collections: CollectionService,
        private products: ProductService,
        private requestContexts: RequestContextService,
    ) {}

    library() {
        return { document: designJsonSchema(), sections: sectionJsonSchemas(), fonts: Object.keys(FONT_STACKS) };
    }

    async forStore(ctx: RequestContext): Promise<StoreDesignView> {
        const channel = storeChannelOf(ctx);
        const design = await this.connection.getRepository(ctx, StoreDesign).findOne({ where: { channelId: channel.id } });
        const [draft, published, scheduled] = await Promise.all(
            [design?.draftRevisionId, design?.publishedRevisionId, design?.scheduledRevisionId].map(id => (id ? this.revisionOf(ctx, channel.id, id) : null)),
        );
        return {
            document: draft?.document ?? DEFAULT_DESIGN,
            draft,
            published,
            publishedAt: design?.publishedAt ?? null,
            scheduled,
            scheduledAt: design?.scheduledAt ?? null,
        };
    }

    async revisions(ctx: RequestContext, take = 20): Promise<StoreDesignRevision[]> {
        const channel = storeChannelOf(ctx);
        return this.connection.getRepository(ctx, StoreDesignRevision).find({
            where: { channelId: channel.id },
            order: { number: 'DESC' },
            take: Math.min(Math.max(take, 1), 100),
        });
    }

    revision(ctx: RequestContext, id: ID): Promise<StoreDesignRevision> {
        return this.revisionOf(ctx, storeChannelOf(ctx).id, id);
    }

    async compare(ctx: RequestContext, fromRevisionId: ID, toRevisionId: ID): Promise<string[]> {
        const channel = storeChannelOf(ctx);
        const [from, to] = await Promise.all([this.revisionOf(ctx, channel.id, fromRevisionId), this.revisionOf(ctx, channel.id, toRevisionId)]);
        return designChanges(from.document, to.document);
    }

    async draftChanges(ctx: RequestContext, document: unknown): Promise<{ changes: string[]; problems: string[] }> {
        const channel = storeChannelOf(ctx);
        const parsed = parseDesign(document);
        if (!parsed.design) {
            return { changes: [], problems: parsed.errors };
        }
        try {
            await this.checkRefs(ctx, parsed.design);
        } catch (error) {
            return { changes: [], problems: [(error as Error).message] };
        }
        const design = await this.connection.getRepository(ctx, StoreDesign).findOne({ where: { channelId: channel.id } });
        const base = design?.draftRevisionId ? await this.revisionOf(ctx, channel.id, design.draftRevisionId) : null;
        return { changes: designChanges(base?.document ?? DEFAULT_DESIGN, parsed.design), problems: [] };
    }

    async updateDraft(ctx: RequestContext, input: UpdateDesignDraftInput): Promise<StoreDesignView> {
        const channel = storeChannelOf(ctx);
        const parsed = parseDesign(input.document);
        if (!parsed.design) {
            throw new UserInputError(`The design isn't valid: ${parsed.errors.join('; ')}`);
        }
        const document = parsed.design;
        await this.checkRefs(ctx, document);
        const note = input.note?.trim() || null;
        if (note && note.length > 200) {
            throw new UserInputError('A revision note can be up to 200 characters');
        }
        const design = await this.lockedDesign(ctx, channel);
        if (input.baseRevisionId != null && !idsAreEqual(input.baseRevisionId, design.draftRevisionId ?? '')) {
            throw new UserInputError('The draft has changed since you read it. Read storeDesign again and make your edit on the latest draft');
        }
        const base = design.draftRevisionId ? await this.revisionOf(ctx, channel.id, design.draftRevisionId) : null;
        const changes = designChanges(base?.document ?? DEFAULT_DESIGN, document);
        if (base && !changes.length) {
            return this.forStore(ctx);
        }
        const revision = await this.connection.getRepository(ctx, StoreDesignRevision).save(
            new StoreDesignRevision({
                channelId: channel.id,
                number: design.revisionCount + 1,
                document,
                changes,
                note,
                basedOnId: base?.id ?? null,
                createdById: ctx.activeUserId ?? null,
                ...(await this.authorOf(ctx)),
            }),
        );
        design.revisionCount = revision.number;
        design.draftRevisionId = revision.id;
        await this.connection.getRepository(ctx, StoreDesign).save(design);
        await this.publishEvent(ctx, channel, 'draft', revision, changes, { previousNumber: base?.number ?? null });
        return this.forStore(ctx);
    }

    async publish(ctx: RequestContext, revisionId?: ID | null, bySchedule = false): Promise<StoreDesignView> {
        const channel = storeChannelOf(ctx);
        const design = await this.lockedDesign(ctx, channel);
        await this.refuseDuringTest(ctx, channel.id);
        const id = revisionId ?? design.draftRevisionId;
        if (!id) {
            throw new UserInputError('There is no draft to publish yet');
        }
        const revision = await this.revisionOf(ctx, channel.id, id);
        if (idsAreEqual(design.publishedRevisionId ?? '', revision.id)) {
            return this.forStore(ctx);
        }
        const previous = design.publishedRevisionId ? await this.revisionOf(ctx, channel.id, design.publishedRevisionId) : null;
        design.publishedRevisionId = revision.id;
        design.publishedAt = new Date();
        if (bySchedule || idsAreEqual(design.scheduledRevisionId ?? '', revision.id)) {
            design.scheduledRevisionId = null;
            design.scheduledAt = null;
        }
        await this.connection.getRepository(ctx, StoreDesign).save(design);
        await this.publishEvent(ctx, channel, 'published', revision, designChanges(previous?.document ?? DEFAULT_DESIGN, revision.document), {
            previousNumber: previous?.number ?? null,
            bySchedule,
        });
        return this.forStore(ctx);
    }

    async schedule(ctx: RequestContext, at: Date | null | undefined, revisionId?: ID | null): Promise<StoreDesignView> {
        const channel = storeChannelOf(ctx);
        const design = await this.lockedDesign(ctx, channel);
        if (!at) {
            if (!design.scheduledRevisionId) {
                return this.forStore(ctx);
            }
            const cancelled = await this.revisionOf(ctx, channel.id, design.scheduledRevisionId);
            design.scheduledRevisionId = null;
            design.scheduledAt = null;
            await this.connection.getRepository(ctx, StoreDesign).save(design);
            await this.publishEvent(ctx, channel, 'unscheduled', cancelled, [], {});
            return this.forStore(ctx);
        }
        await this.refuseDuringTest(ctx, channel.id);
        if (at.getTime() < Date.now() + 60_000) {
            throw new UserInputError('Choose a time at least a minute from now, or publish now');
        }
        if (at.getTime() > Date.now() + 366 * 86_400_000) {
            throw new UserInputError('A design can be scheduled up to a year ahead');
        }
        const id = revisionId ?? design.draftRevisionId;
        if (!id) {
            throw new UserInputError('There is no draft to schedule yet');
        }
        const revision = await this.revisionOf(ctx, channel.id, id);
        if (idsAreEqual(design.publishedRevisionId ?? '', revision.id)) {
            throw new UserInputError(`Revision ${revision.number} is already live`);
        }
        design.scheduledRevisionId = revision.id;
        design.scheduledAt = at;
        await this.connection.getRepository(ctx, StoreDesign).save(design);
        const live = design.publishedRevisionId ? await this.revisionOf(ctx, channel.id, design.publishedRevisionId) : null;
        await this.publishEvent(ctx, channel, 'scheduled', revision, designChanges(live?.document ?? DEFAULT_DESIGN, revision.document), { scheduledAt: at });
        return this.forStore(ctx);
    }

    async revert(ctx: RequestContext, revisionId: ID): Promise<StoreDesignView> {
        const channel = storeChannelOf(ctx);
        const design = await this.lockedDesign(ctx, channel);
        await this.refuseDuringTest(ctx, channel.id);
        if (!design.publishedRevisionId) {
            throw new UserInputError('Nothing has been published yet');
        }
        const [revision, live] = await Promise.all([this.revisionOf(ctx, channel.id, revisionId), this.revisionOf(ctx, channel.id, design.publishedRevisionId)]);
        if (revision.number >= live.number) {
            throw new UserInputError(`Revert goes back to a revision before the live one (${live.number}); publish newer revisions instead`);
        }
        design.publishedRevisionId = revision.id;
        design.publishedAt = new Date();
        await this.connection.getRepository(ctx, StoreDesign).save(design);
        await this.publishEvent(ctx, channel, 'reverted', revision, designChanges(live.document, revision.document), { previousNumber: live.number });
        return this.forStore(ctx);
    }

    async previewLink(ctx: RequestContext, revisionId?: ID | null) {
        const channel = storeChannelOf(ctx);
        const design = await this.connection.getRepository(ctx, StoreDesign).findOne({ where: { channelId: channel.id } });
        const id = revisionId ?? design?.draftRevisionId;
        if (!id) {
            throw new UserInputError('Save a draft first, then preview it');
        }
        const revision = await this.revisionOf(ctx, channel.id, id);
        const expires = Math.floor(Date.now() / 1000) + PREVIEW_DAYS * 86_400;
        const token = `${String(revision.id)}.${expires}.${this.sign(channel.id, revision.id, expires)}`;
        const domain = await this.connection.getRepository(ctx, StoreDomain).findOne({ where: { channelId: channel.id, primary: true } });
        const base = storefrontUrlFor(domain ? addressOf(domain.hostname) : channel.code);
        return { url: `${base}/?preview=${encodeURIComponent(token)}`, token, expiresAt: new Date(expires * 1000), revision };
    }

    async storefrontDesign(ctx: RequestContext, previewToken?: string | null, visitorId?: string | null): Promise<StorefrontDesignView | null> {
        const previewId = previewToken ? this.verifyPreview(ctx.channelId, previewToken) : undefined;
        const previewed = previewId
            ? await this.connection.getRepository(ctx, StoreDesignRevision).findOne({ where: { id: previewId, channelId: ctx.channelId } })
            : null;
        let revision = previewed;
        let experiment: StorefrontDesignView['experiment'] = null;
        if (!revision) {
            const design = await this.connection.getRepository(ctx, StoreDesign).findOne({ where: { channelId: ctx.channelId } });
            const running =
                visitorId && VISITOR_ID.test(visitorId)
                    ? await this.connection.getRepository(ctx, StoreDesignExperiment).findOne({ where: { channelId: ctx.channelId, status: 'running' } })
                    : null;
            experiment = running && visitorId ? { id: running.id, variant: variantOf(running.id, visitorId) } : null;
            const shownId = experiment?.variant === 'b' && running ? running.variantRevisionId : design?.publishedRevisionId;
            revision = shownId ? await this.connection.getRepository(ctx, StoreDesignRevision).findOne({ where: { id: shownId, channelId: ctx.channelId } }) : null;
        }
        if (!revision) {
            return null;
        }
        const assetIds = designRefs(revision.document).asset;
        const assets = assetIds.length ? (await this.assets.findAll(ctx, { filter: { id: { in: assetIds } }, take: 100 })).items : [];
        return { revisionId: revision.id, number: revision.number, preview: !!previewed, document: revision.document, assets, experiment };
    }

    async publishedPrimaryColor(ctx: RequestContext): Promise<string | null> {
        const design = await this.connection.getRepository(ctx, StoreDesign).findOne({ where: { channelId: ctx.channelId } });
        if (!design?.publishedRevisionId) {
            return null;
        }
        const revision = await this.connection.getRepository(ctx, StoreDesignRevision).findOne({ where: { id: design.publishedRevisionId } });
        return revision?.document.tokens.color.primary.$value ?? null;
    }

    async publishDue(): Promise<{ published: number }> {
        const due = await this.connection.rawConnection.getRepository(StoreDesign).find({
            where: { scheduledAt: LessThanOrEqual(new Date()), scheduledRevisionId: Not(IsNull()) },
            relations: { channel: true },
        });
        let published = 0;
        for (const design of due) {
            const ctx = await this.requestContexts.create({ apiType: 'admin', channelOrToken: design.channel });
            await this.connection.withTransaction(ctx, async transactionCtx => {
                const current = await this.connection
                    .getRepository(transactionCtx, StoreDesign)
                    .findOne({ where: { id: design.id, scheduledAt: LessThanOrEqual(new Date()), scheduledRevisionId: Not(IsNull()) } });
                if (current?.scheduledRevisionId) {
                    await this.publish(transactionCtx, current.scheduledRevisionId, true);
                    published++;
                }
            });
        }
        return { published };
    }

    private async lockedDesign(ctx: RequestContext, channel: Channel): Promise<StoreDesign> {
        const repository = this.connection.getRepository(ctx, StoreDesign);
        await repository.createQueryBuilder().insert().values({ channelId: channel.id, revisionCount: 0 }).orIgnore().execute();
        return repository
            .createQueryBuilder('design')
            .setLock('pessimistic_write')
            .where('design.channelId = :channelId', { channelId: channel.id })
            .getOneOrFail();
    }

    private async refuseDuringTest(ctx: RequestContext, channelId: ID): Promise<void> {
        if (await this.connection.getRepository(ctx, StoreDesignExperiment).exists({ where: { channelId, status: 'running' } })) {
            throw new UserInputError('A design test is running. Stop it first, keeping the live design or publishing the tested one');
        }
    }

    private async revisionOf(ctx: RequestContext, channelId: ID, id: ID): Promise<StoreDesignRevision> {
        const revision = await this.connection.getRepository(ctx, StoreDesignRevision).findOne({ where: { id, channelId } });
        if (!revision) {
            throw new UserInputError(`Design revision ${String(id)} isn't in this store`);
        }
        return revision;
    }

    private async checkRefs(ctx: RequestContext, document: DesignDocument): Promise<void> {
        const refs = designRefs(document);
        for (const id of refs.asset) {
            if (!(await this.assets.findOne(ctx, id))) throw new UserInputError(`asset:${id} isn't in this store`);
        }
        for (const id of refs.collection) {
            if (!(await this.collections.findOne(ctx, id))) throw new UserInputError(`collection:${id} isn't in this store`);
        }
        for (const id of refs.product) {
            if (!(await this.products.findOne(ctx, id))) throw new UserInputError(`product:${id} isn't in this store`);
        }
    }

    private async authorOf(ctx: RequestContext): Promise<{ author: string | null; source: DesignRevisionSource }> {
        const source: DesignRevisionSource =
            ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY ? 'assistant' : ctx.activeUserId != null ? 'dashboard' : 'system';
        if (ctx.activeUserId == null) {
            return { author: null, source };
        }
        const administrator = await this.connection
            .getRepository(ctx, Administrator)
            .findOne({ where: { user: { id: ctx.activeUserId } }, select: { id: true, firstName: true, lastName: true, emailAddress: true } });
        const name = administrator ? `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress : null;
        return { author: name, source };
    }

    private async publishEvent(
        ctx: RequestContext,
        channel: Channel,
        action: StoreDesignAction,
        revision: StoreDesignRevision,
        changes: string[],
        details: StoreDesignEvent['details'],
    ): Promise<void> {
        await this.eventBus.publish(new StoreDesignEvent(ctx, channel, action, { id: revision.id, number: revision.number }, changes, ctx.activeUserId, details));
    }

    private sign(channelId: ID, revisionId: ID, expires: number): string {
        return createHmac('sha256', this.key).update(`${String(channelId)}:${String(revisionId)}:${expires}`).digest('base64url');
    }

    private verifyPreview(channelId: ID, token: string): string | undefined {
        const [revisionId, expiresText, signature] = token.split('.');
        const expires = Number(expiresText);
        if (!revisionId || !signature || !Number.isInteger(expires) || expires * 1000 < Date.now()) {
            return undefined;
        }
        const expected = Buffer.from(this.sign(channelId, revisionId, expires));
        const given = Buffer.from(signature);
        return expected.length === given.length && timingSafeEqual(expected, given) ? revisionId : undefined;
    }
}
