import { Injectable } from '@nestjs/common';
import { HistoryEntryType } from '@vendure/common/lib/generated-types';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Administrator,
    AssetEvent,
    Channel,
    CollectionEvent,
    CustomerEvent,
    FacetEvent,
    FacetValueEvent,
    FulfillmentEvent,
    HistoryEntryEvent,
    ID,
    Logger,
    Order,
    OrderStateTransitionEvent,
    PaymentMethodEvent,
    PaymentStateTransitionEvent,
    ProductEvent,
    ProductVariant,
    ProductVariantEvent,
    ProductVariantPriceEvent,
    PromotionEvent,
    RefundStateTransitionEvent,
    RequestContext,
    ShippingMethodEvent,
    StockLevel,
    StockMovementEvent,
    TransactionalConnection,
    UserInputError,
    VendureEvent,
} from '@vendure/core';
import { In, LessThan } from 'typeorm';
import { AssistantRequest } from '../../assistant/api/assistant-guard.apollo-plugin';
import { AssistantApprovalEvent, AssistantPictureEvent } from '../../assistant/assistant.events';
import { AssistantApproval } from '../../assistant/entities/assistant-approval.entity';
import { recipeTitlesByTurn } from '../../assistant/services/assistant-skill-use.service';
import { FeeTerms, PlatformFeeEvent, StorePaymentsEvent } from '../../payments/payments.events';
import { STOREFRONT_SETTING_LABELS, StorefrontSettingsEvent } from '../../checkout/checkout.events';
import { StoreEvent, StoreTaxEvent } from '../../stores/store.events';
import { DesignEvent } from '../../designs/designs.events';
import { StudioDesignEvent, type StudioOrigin } from '../../studio/studio.events';
import { StoreInvitationEvent, StoreMemberEvent } from '../../team/team.events';
import { WebResearchEvent } from '../../web/web.events';
import { ActivitySource, StoreAuditEvent } from '../entities/store-audit-event.entity';
import { takePreviousPrice } from '../previous-prices.subscriber';

const ASSISTANT_STRATEGY = 'endofszn-assistant';
const RETENTION_DAYS = 365;

export const RECORDED_EVENTS = [
    ProductEvent,
    ProductVariantEvent,
    ProductVariantPriceEvent,
    StockMovementEvent,
    CollectionEvent,
    FacetEvent,
    FacetValueEvent,
    PromotionEvent,
    ShippingMethodEvent,
    PaymentMethodEvent,
    CustomerEvent,
    AssetEvent,
    OrderStateTransitionEvent,
    PaymentStateTransitionEvent,
    RefundStateTransitionEvent,
    FulfillmentEvent,
    HistoryEntryEvent,
    StoreEvent,
    StoreMemberEvent,
    StoreInvitationEvent,
    AssistantApprovalEvent,
    AssistantPictureEvent,
    WebResearchEvent,
    StorePaymentsEvent,
    PlatformFeeEvent,
    StoreTaxEvent,
    StorefrontSettingsEvent,
    StudioDesignEvent,
    DesignEvent,
];

const PICTURE_EDITS: Record<string, string> = {
    'remove-background': 'Removed the background of',
    'new-background': 'Gave a new setting to',
    extend: 'Extended',
    upscale: 'Upscaled',
    replace: 'Replaced part of',
    recolor: 'Recoloured part of',
};

const PAYMENTS_SUMMARIES: Record<StorePaymentsEvent['type'], string> = {
    started: 'Started setting up card payments',
    live: 'Card payments are live',
    'action-needed': 'Stripe needs more details before the store can take card payments',
    rejected: "Stripe turned down the store's payments account",
};

interface Entry {
    channelId?: ID;
    actorUserId?: ID;
    action: string;
    entity: string;
    entityId?: ID | null;
    summary: string;
    changes?: Record<string, { before: unknown; after: unknown }> | null;
    origin?: StudioOrigin;
}

export interface ActivityView {
    id: ID;
    createdAt: Date;
    source: ActivitySource;
    who: string;
    actor: string;
    onBehalfOf: string | null;
    approvedBy: string | null;
    approval: string | null;
    action: string;
    entity: string;
    entityId: string | null;
    summary: string;
    changes: Record<string, { before: unknown; after: unknown }> | null;
    runId: string | null;
    recipes: string[];
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const nameOf = (entity: { translations?: Array<{ name?: string }>; name?: string; code?: string; id?: ID } | undefined) =>
    entity?.translations?.[0]?.name || entity?.name || entity?.code || (entity?.id != null ? `#${String(entity.id)}` : '');
const money = (amount: number | null | undefined) => (amount == null ? '?' : (amount / 100).toFixed(2));
const feeText = (fee: FeeTerms) =>
    fee.enabled ? `${fee.percentBps / 100}%${fee.fixedMinor ? ` + ${money(fee.fixedMinor)}` : ''}` : 'no fee';

@Injectable()
export class StoreActivityService {
    constructor(private connection: TransactionalConnection) {}

    async onEvent(event: VendureEvent & { ctx: RequestContext }): Promise<void> {
        const ctx = event.ctx;
        if (ctx.apiType !== 'admin') {
            return;
        }
        const entries = await this.entriesOf(event);
        for (const entry of entries) {
            await this.record(ctx, entry);
        }
    }

    async list(ctx: RequestContext, options: { take?: number | null; skip?: number | null; entity?: string | null; source?: string | null; runIds?: string[] | null } = {}) {
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
            throw new UserInputError('Select a store first');
        }
        const query = this.connection
            .getRepository(ctx, StoreAuditEvent)
            .createQueryBuilder('event')
            .where('event.channelId = :channelId', { channelId: ctx.channelId })
            .orderBy('event.createdAt', 'DESC')
            .addOrderBy('event.id', 'DESC')
            .take(Math.min(Math.max(options.take ?? 25, 1), 100))
            .skip(Math.max(options.skip ?? 0, 0));
        if (options.entity) query.andWhere('event.entity = :entity', { entity: options.entity });
        if (options.source) query.andWhere('event.source = :source', { source: options.source });
        if (options.runIds?.length) query.andWhere('event.runId IN (:...runIds)', { runIds: options.runIds.slice(0, 50) });
        const [rows, totalItems] = await query.getManyAndCount();
        const turnOf = (row: StoreAuditEvent) => (row.source === 'assistant' ? row.turnId ?? row.runId : null);
        const recipes = await recipeTitlesByTurn(
            this.connection,
            rows.map(turnOf).filter((key): key is string => !!key),
        );
        return { items: rows.map(row => this.view(row, recipes.get(turnOf(row) ?? '') ?? [])), totalItems };
    }

    async removeExpired(): Promise<number> {
        const result = await this.connection.rawConnection
            .getRepository(StoreAuditEvent)
            .delete({ createdAt: LessThan(new Date(Date.now() - RETENTION_DAYS * 86_400_000)) });
        return result.affected ?? 0;
    }

    private view(row: StoreAuditEvent, recipes: string[]): ActivityView {
        const person = row.actorName ?? 'Someone';
        const assistant = row.source === 'assistant';
        const approval =
            assistant && row.approvalScope
                ? row.approvalScope === 'thread'
                    ? `for this chat${row.approvalExpiresAt ? `, until ${row.approvalExpiresAt.toISOString()}` : ''}`
                    : 'once'
                : null;
        const actor = assistant ? 'Assistant' : row.source === 'system' ? 'EndofSzn' : person;
        const who = assistant ? `Assistant, on behalf of ${person}${approval ? `, approved by ${person}` : ''}` : actor;
        return {
            id: row.id,
            createdAt: row.createdAt,
            source: row.source,
            who,
            actor,
            onBehalfOf: assistant ? person : null,
            approvedBy: approval ? person : null,
            approval,
            action: row.action,
            entity: row.entity,
            entityId: row.entityId,
            summary: row.summary,
            changes: row.changes,
            runId: row.runId,
            recipes,
        };
    }

    private async record(ctx: RequestContext, entry: Entry): Promise<void> {
        const channelId = entry.channelId ?? ctx.channelId;
        const channel = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: channelId }, select: { id: true, code: true } });
        if (!channel || channel.code === DEFAULT_CHANNEL_CODE) {
            return;
        }
        const req = ctx.req as AssistantRequest | undefined;
        const info = entry.origin ? { actor: entry.origin.assistant ?? undefined, runId: entry.origin.runId ?? undefined, approvalId: undefined, turnId: undefined, toolCallId: undefined } : req?.endofsznAssistant;
        const assistant = entry.origin ? entry.origin.source === 'assistant' : ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY;
        const actorUserId = entry.origin ? (entry.origin.actorUserId ?? undefined) : (entry.actorUserId ?? (req ? ctx.activeUserId : undefined));
        const source: ActivitySource = assistant ? 'assistant' : actorUserId != null ? 'dashboard' : 'system';
        const approval =
            assistant && info?.approvalId
                ? await this.connection.rawConnection.getRepository(AssistantApproval).findOne({ where: { id: info.approvalId } })
                : null;
        try {
            await this.connection.rawConnection.getRepository(StoreAuditEvent).save(
                new StoreAuditEvent({
                    channelId: channel.id,
                    source,
                    actorUserId: actorUserId ?? null,
                    actorName: actorUserId != null ? await this.personName(actorUserId) : null,
                    assistant: assistant ? info?.actor ?? 'merchant-assistant' : null,
                    approvalId: approval?.id ?? null,
                    approvalScope: approval?.scope ?? null,
                    approvalLabel: approval?.subjectLabel ?? null,
                    approvalExpiresAt: approval?.expiresAt ?? null,
                    action: entry.action,
                    entity: entry.entity,
                    entityId: entry.entityId != null ? String(entry.entityId) : null,
                    summary: entry.summary.slice(0, 1000),
                    changes: (entry.changes as StoreAuditEvent['changes']) ?? null,
                    requestId: req?.header('x-request-id') ?? req?.header('x-amzn-trace-id') ?? null,
                    runId: info?.runId ?? null,
                    turnId: info?.turnId ?? null,
                    toolCallId: info?.toolCallId ?? null,
                }),
            );
        } catch (error) {
            Logger.error(`Could not record activity "${entry.summary}": ${String(error)}`, 'StoreActivity');
        }
    }

    private async personName(userId: ID): Promise<string | null> {
        const administrator = await this.connection.rawConnection
            .getRepository(Administrator)
            .findOne({ where: { user: { id: userId } }, select: { id: true, firstName: true, lastName: true, emailAddress: true } });
        return administrator ? `${administrator.firstName} ${administrator.lastName}`.trim() || administrator.emailAddress : null;
    }

    private async skus(variantIds: ID[]): Promise<Map<string, string>> {
        const variants = variantIds.length
            ? await this.connection.rawConnection
                  .getRepository(ProductVariant)
                  .find({ where: { id: In(variantIds) }, select: { id: true, sku: true }, withDeleted: true })
            : [];
        return new Map(variants.map(variant => [String(variant.id), variant.sku]));
    }

    private async orderCode(orderId: ID | undefined): Promise<string> {
        if (orderId == null) return '';
        const order = await this.connection.rawConnection.getRepository(Order).findOne({ where: { id: orderId }, select: { id: true, code: true } });
        return order ? `#${order.code}` : `#${String(orderId)}`;
    }

    private async entriesOf(event: VendureEvent): Promise<Entry[]> {
        if (event instanceof WebResearchEvent) {
            const { detail } = event;
            const changes = Object.fromEntries(
                Object.entries({ query: detail.query, kind: detail.kind, url: detail.url, provider: detail.provider })
                    .filter(([, value]) => value !== undefined)
                    .map(([key, value]) => [key, { before: null, after: value }]),
            );
            const summary =
                event.type === 'searched'
                    ? `Searched the web${detail.kind && detail.kind !== 'web' ? ` (${detail.kind})` : ''} for “${(detail.query ?? '').slice(0, 300)}”`
                    : `Opened ${detail.url?.slice(0, 500) ?? 'a web page'} to research it`;
            return [{ action: event.type, entity: 'WebResearch', entityId: null, summary, changes }];
        }
        if (event instanceof AssistantPictureEvent) {
            const { made } = event;
            const changes = Object.fromEntries(
                Object.entries({
                    job: made.job,
                    prompt: made.prompt,
                    find: made.find,
                    aspectRatio: made.aspectRatio,
                    provider: made.provider,
                    model: made.model,
                    costCents: made.costCents,
                    source: made.source?.name,
                })
                    .filter(([, value]) => value !== undefined)
                    .map(([key, value]) => [key, { before: null, after: value }]),
            );
            const prompt = made.prompt ? `: “${made.prompt.slice(0, 300)}”` : '';
            if (event.type === 'added') {
                const where = event.added?.target ? `to ${event.added.target}` : `to the store as ${event.added?.assetName ?? 'a picture'}`;
                return [{ action: 'created', entity: 'Picture', entityId: event.added?.assetId ?? null, summary: `Added a picture made with ${made.label} ${where}`, changes }];
            }
            const count = event.files.length;
            const summary =
                event.type === 'made'
                    ? `Made ${count === 1 ? 'a picture' : `${count} pictures`} with ${made.label}${prompt}`
                    : `${PICTURE_EDITS[made.job] ?? 'Edited'} ${made.source?.name ?? 'a picture'} with ${made.label}${prompt}`;
            return [{ action: event.type, entity: 'Picture', entityId: event.files[0]?.id ?? null, summary, changes }];
        }
        if (event instanceof StoreEvent) {
            const fields = Object.keys(event.changes);
            return [
                {
                    channelId: event.store.id,
                    actorUserId: event.actorUserId,
                    action: event.type,
                    entity: 'Store',
                    entityId: event.store.id,
                    summary: event.type === 'created' ? 'Created the store' : `Changed the store's ${fields.join(', ')}`,
                    changes: event.type === 'updated' ? event.changes : null,
                },
            ];
        }
        if (event instanceof StoreMemberEvent) {
            const name = (await this.personName(event.memberUserId)) ?? 'a member';
            const summary =
                event.type === 'joined'
                    ? `${name} joined as ${event.role.after?.toLowerCase()}`
                    : event.type === 'removed'
                      ? `Removed ${name} from the team`
                      : `Changed ${name}'s role to ${event.role.after?.toLowerCase()}`;
            return [
                {
                    channelId: event.store.id,
                    actorUserId: event.actorUserId,
                    action: event.type,
                    entity: 'StoreMember',
                    entityId: event.memberUserId,
                    summary,
                    changes: { role: { before: event.role.before, after: event.role.after } },
                },
            ];
        }
        if (event instanceof StoreInvitationEvent) {
            const role = event.invitation.role.toLowerCase();
            const summary =
                event.type === 'sent'
                    ? `Invited ${event.invitation.emailAddress} as ${role}`
                    : event.type === 'revoked'
                      ? `Revoked the invitation for ${event.invitation.emailAddress}`
                      : `${event.invitation.emailAddress} accepted the invitation`;
            return [{ channelId: event.store.id, actorUserId: event.actorUserId, action: event.type, entity: 'StoreInvitation', entityId: event.invitation.id, summary }];
        }
        if (event instanceof StoreTaxEvent) {
            const { region, before, after } = event;
            const summary =
                after == null
                    ? `Removed the tax rate for ${region.name} (${before}%)`
                    : before == null
                      ? `Set the tax rate for ${region.name} to ${after}%`
                      : `Changed the tax rate for ${region.name}: ${before}% → ${after}%`;
            return [
                {
                    channelId: event.store.id,
                    actorUserId: event.actorUserId,
                    action: after == null ? 'deleted' : before == null ? 'created' : 'updated',
                    entity: 'TaxRate',
                    entityId: event.store.id,
                    summary,
                    changes: { [region.code]: { before, after } },
                },
            ];
        }
        if (event instanceof StorefrontSettingsEvent) {
            const fields = Object.keys(event.changes).map(field => STOREFRONT_SETTING_LABELS[field] ?? field);
            return [
                {
                    channelId: event.store.id,
                    actorUserId: event.actorUserId,
                    action: 'updated',
                    entity: { checkout: 'CheckoutSettings', cart: 'CartSettings', brand: 'StoreBrand' }[event.area],
                    entityId: event.store.id,
                    summary: event.area === 'brand' ? `Changed the store's brand: ${fields.join(', ')}` : `Changed the ${event.area} settings: ${fields.join(', ')}`,
                    changes: event.changes,
                },
            ];
        }
        if (event instanceof StudioDesignEvent) {
            const { name } = event.design;
            const { version, files = [], previousName, message } = event.details;
            const listed = files.length > 5 ? `${files.slice(0, 5).join(', ')} and ${files.length - 5} more` : files.join(', ');
            const summaries: Record<StudioDesignEvent['action'], string> = {
                created: `Created the storefront design ${name}`,
                duplicated: `Copied a storefront design as ${name}${message ? ` (${message.toLowerCase()})` : ''}`,
                renamed: `Renamed the design ${previousName ?? ''} to ${name}`.replace('design  to', 'design to'),
                archived: `Archived the design ${name}`,
                unarchived: `Brought back the design ${name}`,
                restored: `Restored an older version of ${name} as version ${version}${message ? `: ${message}` : ''}`,
                saved: `Saved ${listed} in ${name}${version ? ` as version ${version}` : ''}`,
                version: `Saved version ${version} of ${name}${message ? `: ${message}` : ''}`,
                deployed: `Started deploying version ${version} of ${name}`,
                'set-live': `Put version ${version} of ${name} live`,
                'rolled-back': `Rolled the storefront back to ${message ?? `version ${version} of ${name}`}`,
            };
            return [
                {
                    channelId: event.store.id,
                    action: event.action,
                    entity: 'StudioDesign',
                    entityId: event.design.id,
                    summary: summaries[event.action],
                    changes: event.action === 'renamed' ? { name: { before: previousName ?? null, after: name } } : null,
                    origin: event.details.origin,
                },
            ];
        }
        if (event instanceof DesignEvent) {
            const { name } = event.design;
            const { version, changeRequest, title, previousName, overrides = [], failedChecks = [] } = event.details;
            const cr = changeRequest ? `change request ${changeRequest}${title ? ` (${title})` : ''}` : 'a change request';
            const summaries: Record<DesignEvent['action'], string> = {
                created: `Created the storefront design ${name}`,
                duplicated: `Copied a storefront design as ${name}`,
                renamed: `Renamed the design ${previousName ? `${previousName} ` : ''}to ${name}`,
                'change-request-opened': `Opened ${cr} on ${name}`,
                'change-request-closed': `Closed ${cr} on ${name}`,
                'change-request-reopened': `Reopened ${cr} on ${name}`,
                saved: `Saved edits to ${cr} on ${name}`,
                merged: `Merged ${cr} into ${name}${version ? ` as version ${version}` : ''}`,
                published: `Put version ${version ?? '?'} of ${name} live${overrides.length ? `, past failed checks: ${overrides.join(', ')}` : ''}`,
                pushed: `Pushed work to ${cr}${failedChecks.length ? `; failed: ${failedChecks.join(', ')}` : '; checks passed'}`,
            };
            return [
                {
                    channelId: event.store.id,
                    action: event.action,
                    entity: 'Design',
                    entityId: event.design.id,
                    summary: summaries[event.action],
                    // What the step produced, for cards that link to it: the change request and the version.
                    changes: {
                        ...(changeRequest ? { changeRequest: { before: null, after: changeRequest } } : {}),
                        ...(version ? { version: { before: null, after: version } } : {}),
                    },
                    origin: event.details.origin,
                },
            ];
        }
        if (event instanceof StorePaymentsEvent) {
            return [
                {
                    channelId: event.store.id,
                    actorUserId: event.actorUserId,
                    action: event.type,
                    entity: 'StorePayments',
                    entityId: event.store.id,
                    summary: PAYMENTS_SUMMARIES[event.type],
                },
            ];
        }
        if (event instanceof PlatformFeeEvent) {
            if (!event.store) return [];
            return [
                {
                    channelId: event.store.id,
                    actorUserId: event.actorUserId,
                    action: 'updated',
                    entity: 'PlatformFee',
                    entityId: event.store.id,
                    summary: `Platform fee: ${feeText(event.before)} → ${feeText(event.after)}`,
                    changes: { platformFee: { before: event.before, after: event.after } },
                },
            ];
        }
        if (event instanceof AssistantApprovalEvent) {
            const approval = event.approval;
            const summary =
                event.type === 'revoked'
                    ? `Stopped allowing ${approval.subjectLabel}`
                    : approval.status === 'approved'
                      ? `Allowed ${approval.subjectLabel} ${approval.scope === 'thread' ? 'for the chat' : 'once'}`
                      : `${capitalize(approval.status)} ${approval.subjectLabel}${approval.reason ? `: ${approval.reason}` : ''}`;
            return [
                {
                    channelId: approval.channelId,
                    actorUserId: approval.userId,
                    action: event.type === 'revoked' ? 'revoked' : approval.status,
                    entity: 'AssistantApproval',
                    entityId: approval.id,
                    summary,
                },
            ];
        }
        if (event instanceof ProductVariantPriceEvent) {
            const rows: Array<{ id: ID; variantId: ID }> = event.entity.length
                ? await this.connection.rawConnection.query('SELECT "id", "variantId" FROM "product_variant_price" WHERE "id" = ANY($1)', [
                      event.entity.map(price => price.id),
                  ])
                : [];
            const variantOf = (price: { id: ID; variant?: { id: ID } }) =>
                price.variant?.id ?? rows.find(row => String(row.id) === String(price.id))?.variantId;
            const skus = await this.skus(event.entity.map(price => variantOf(price)).filter((id): id is ID => id != null));
            return event.entity.map(price => {
                const variantId = variantOf(price);
                const before = event.type === 'created' ? null : takePreviousPrice(price.id) ?? null;
                return {
                    action: event.type,
                    entity: 'ProductVariantPrice',
                    entityId: variantId ?? null,
                    summary: `Price of ${skus.get(String(variantId)) ?? `variant ${String(variantId)}`} ${
                        before != null ? `${money(before)} → ` : ''
                    }${money(price.price)} ${price.currencyCode}`,
                    changes: { price: { before, after: price.price } },
                };
            });
        }
        if (event instanceof StockMovementEvent) {
            const movements = event.stockMovements.filter(movement => movement.type === 'ADJUSTMENT');
            const skus = await this.skus(movements.map(movement => movement.productVariant?.id).filter((id): id is ID => id != null));
            const entries: Entry[] = [];
            for (const movement of movements) {
                const variantId = movement.productVariant?.id;
                const level = variantId
                    ? await this.connection.rawConnection.getRepository(StockLevel).findOne({
                          where: { productVariantId: variantId, stockLocationId: movement.stockLocationId },
                      })
                    : null;
                const after = level?.stockOnHand ?? null;
                entries.push({
                    action: 'adjusted',
                    entity: 'Stock',
                    entityId: variantId ?? null,
                    summary: `Stock of ${skus.get(String(variantId)) ?? `variant ${String(variantId)}`} ${
                        movement.quantity > 0 ? '+' : ''
                    }${movement.quantity}`,
                    changes: { stockOnHand: { before: after != null ? after - movement.quantity : null, after } },
                });
            }
            return entries;
        }
        if (event instanceof ProductVariantEvent) {
            return event.entity.map(variant => ({
                action: event.type,
                entity: 'ProductVariant',
                entityId: variant.id,
                summary: `${capitalize(event.type)} variant ${variant.sku}`,
            }));
        }
        if (event instanceof OrderStateTransitionEvent) {
            return [
                {
                    action: 'transitioned',
                    entity: 'Order',
                    entityId: event.order.id,
                    summary: `Order #${event.order.code}: ${event.fromState} → ${event.toState}`,
                    changes: { state: { before: event.fromState, after: event.toState } },
                },
            ];
        }
        if (event instanceof PaymentStateTransitionEvent) {
            return [
                {
                    action: 'transitioned',
                    entity: 'Payment',
                    entityId: event.payment.id,
                    summary: `Payment on order #${event.order.code}: ${event.fromState} → ${event.toState}`,
                    changes: { state: { before: event.fromState, after: event.toState } },
                },
            ];
        }
        if (event instanceof RefundStateTransitionEvent) {
            return [
                {
                    action: 'transitioned',
                    entity: 'Refund',
                    entityId: event.refund.id,
                    summary: `Refund of ${money(event.refund.total)} on order #${event.order.code}: ${event.fromState} → ${event.toState}`,
                    changes: { state: { before: event.fromState, after: event.toState } },
                },
            ];
        }
        if (event instanceof FulfillmentEvent) {
            return [{ action: event.type, entity: 'Fulfillment', entityId: event.entity.id, summary: `${capitalize(event.type)} a fulfilment (${event.entity.method || 'manual'})` }];
        }
        if (event instanceof HistoryEntryEvent) {
            const input = event.input as { type?: string; data?: { note?: string } } | undefined;
            if (event.historyType !== 'order' || event.type !== 'created' || input?.type !== HistoryEntryType.ORDER_NOTE) return [];
            const orderId = (event.entity as { order?: { id: ID } }).order?.id;
            const note = input.data?.note ? `: ${input.data.note}` : '';
            return [{ action: 'noted', entity: 'Order', entityId: orderId ?? null, summary: `Added a note to order ${await this.orderCode(orderId)}${note}` }];
        }
        const simple: Array<[new (...args: never[]) => VendureEvent, string]> = [
            [ProductEvent, 'product'],
            [CollectionEvent, 'collection'],
            [FacetEvent, 'facet'],
            [FacetValueEvent, 'facet value'],
            [PromotionEvent, 'promotion'],
            [ShippingMethodEvent, 'shipping method'],
            [PaymentMethodEvent, 'payment method'],
            [CustomerEvent, 'customer'],
            [AssetEvent, 'asset'],
        ];
        for (const [type, label] of simple) {
            if (event instanceof type) {
                const { entity, type: action } = event as unknown as { entity: { id: ID; emailAddress?: string }; type: string };
                const name = label === 'customer' ? entity.emailAddress ?? `#${String(entity.id)}` : nameOf(entity as never);
                return [
                    {
                        action,
                        entity: label.replace(/(^|\s)(\w)/g, (_, space, letter: string) => letter.toUpperCase()),
                        entityId: entity.id,
                        summary: `${capitalize(action)} ${label} ${name}`.trim(),
                    },
                ];
            }
        }
        return [];
    }
}
