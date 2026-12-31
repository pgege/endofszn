import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import type { EventEnvelope, EventPayload, EventType } from '@endofszn/messaging-contract';
import { Channel, EventBus, ID, JobQueue, JobQueueService, Logger, RequestContext, TransactionalConnection, VendureEvent } from '@vendure/core';
import { randomUUID } from 'node:crypto';
import { IsNull, LessThan } from 'typeorm';
import { PlatformContextService } from '../../tenancy/services/platform-context.service';
import { MessagingOutbox, type PendingBuild } from './messaging-outbox.entity';

const MESSAGING_URL = () => (process.env.MESSAGING_URL ?? 'http://localhost:3104').replace(/\/$/, '');
const QUEUE = 'messaging-outbox';
/** Delivered rows are kept a week (to look into a problem), then removed by the sweep. */
const KEEP_DELIVERED_MS = 7 * 86_400_000;

/** Published (after the transaction commits) when an outbox row is written, so its delivery is queued then. */
export class MessagingOutboxWritten extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public rowId: ID,
    ) {
        super();
    }
}

interface Envelope<T extends EventType> {
    type: T;
    store: string | null;
    actor: EventEnvelope['actor'];
    subject: EventEnvelope['subject'];
}

export interface OutboxInput<T extends EventType> extends Envelope<T> {
    payload: EventPayload<T>;
}

/** Builds an event's payload after the change committed, in a platform context on the event's store. */
export type PayloadBuilder = (ctx: RequestContext, input: PendingBuild['input']) => Promise<object | null>;

/**
 * Commerce's side of the messaging pipeline. Producers write events here inside the transaction of the change; a
 * job sends each one to the messaging service with retries (backoff up to hours), and a sweep re-queues any row a
 * crash left behind. Commerce never sends email itself.
 */
@Injectable()
export class MessagingOutboxService implements OnApplicationBootstrap {
    private queue: JobQueue<{ rowId: ID }>;
    private builders = new Map<string, PayloadBuilder>();

    constructor(
        private connection: TransactionalConnection,
        private jobQueues: JobQueueService,
        private eventBus: EventBus,
        private platform: PlatformContextService,
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        this.queue = await this.jobQueues.createQueue({ name: QUEUE, process: job => this.deliver(job.data.rowId) });
        this.eventBus.ofType(MessagingOutboxWritten).subscribe(event => {
            void this.queue.add({ rowId: event.rowId }).catch(error => Logger.warn(`Couldn't queue outbox row ${event.rowId}: ${String(error)}`, 'Messaging'));
        });
    }

    /** A payload builder for `writeLater`, registered once by a producer. */
    registerBuilder(name: string, builder: PayloadBuilder): void {
        this.builders.set(name, builder);
    }

    /** Writes an event in the caller's transaction (pass the event's ctx). */
    async write<T extends EventType>(ctx: RequestContext, input: OutboxInput<T>): Promise<void> {
        await this.insert(ctx, input, input.payload, null);
    }

    /**
     * Writes an event in the caller's transaction whose payload is built by the delivery job: only a row is inserted
     * with the change, so nothing that reads more data can fail the change itself. A builder returning null means the
     * event no longer applies (an order with no email address), and the row is closed without sending.
     */
    async writeLater<T extends EventType>(ctx: RequestContext, input: Envelope<T>, builder: string, builderInput: PendingBuild['input']): Promise<void> {
        if (!this.builders.has(builder)) throw new Error(`No messaging payload builder ${builder}`);
        await this.insert(ctx, input, null, { builder, input: builderInput });
    }

    private async insert(ctx: RequestContext, input: Envelope<EventType>, payload: object | null, pendingBuild: MessagingOutbox['pendingBuild']): Promise<void> {
        const eventId = `commerce:${randomUUID()}`;
        const envelope = { id: eventId, type: input.type, store: input.store, occurredAt: new Date().toISOString(), actor: input.actor, subject: input.subject, payload };
        const row = await this.connection
            .getRepository(ctx, MessagingOutbox)
            .save(new MessagingOutbox({ eventId, type: input.type, envelope, pendingBuild, deliveredAt: null, refusedAt: null, attempts: 0, lastError: null }));
        await this.eventBus.publish(new MessagingOutboxWritten(ctx, row.id));
    }

    /** Sends one row to messaging (building its payload first when pending); throws to have the job retried. */
    async deliver(rowId: ID): Promise<void> {
        const repository = this.connection.rawConnection.getRepository(MessagingOutbox);
        const row = await repository.findOne({ where: { id: rowId } });
        if (!row || row.deliveredAt || row.refusedAt) return;
        if (row.pendingBuild) {
            const payload = await this.build(row).catch(async error => {
                await repository.update({ id: row.id }, { attempts: row.attempts + 1, lastError: `Building the payload: ${String(error)}`.slice(0, 500) });
                throw error;
            });
            if (!payload) {
                await repository.update({ id: row.id }, { deliveredAt: new Date(), pendingBuild: null, lastError: 'Nothing to send' });
                return;
            }
            row.envelope = { ...row.envelope, payload };
            row.pendingBuild = null;
            await repository.save(row);
        }
        const response = await fetch(`${MESSAGING_URL()}/internal/events`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
            body: JSON.stringify(row.envelope),
            signal: AbortSignal.timeout(15_000),
        }).catch(error => ({ ok: false, status: 0, text: async () => String(error) }) as const);
        if (response.ok) {
            await repository.update({ id: row.id }, { deliveredAt: new Date(), attempts: row.attempts + 1, lastError: null });
            return;
        }
        const detail = `${response.status || 'no answer'}: ${(await response.text()).slice(0, 300)}`;
        // Messaging refusing the event itself (400) won't change on retry: it's a producer bug, logged loudly and left.
        if (response.status === 400) {
            await repository.update({ id: row.id }, { attempts: row.attempts + 1, lastError: detail, refusedAt: new Date() });
            Logger.error(`Messaging refused outbox event ${row.eventId} (${row.type}): ${detail}`, 'Messaging');
            return;
        }
        await repository.update({ id: row.id }, { attempts: row.attempts + 1, lastError: detail });
        throw new Error(`Messaging didn't take outbox event ${row.eventId}: ${detail}`);
    }

    private async build(row: MessagingOutbox): Promise<object | null> {
        const { builder, input } = row.pendingBuild!;
        const build = this.builders.get(builder);
        if (!build) throw new Error(`No messaging payload builder ${builder}`);
        const code = row.envelope.store as string | null;
        const channel = code ? await this.connection.rawConnection.getRepository(Channel).findOne({ where: { code } }) : null;
        if (code && !channel) return null;
        const platform = await this.platform.superadmin();
        return build(channel ? platform.copy(channel) : platform, input);
    }

    /**
     * Every minute: a row never tried a few minutes after it was written (a crash between commit and queueing) is
     * queued; a row whose job gave up is tried again hourly. Rows a job is still retrying, and rows messaging refused,
     * are left. Delivered rows older than a week are removed.
     */
    async sweep(): Promise<number> {
        const now = Date.now();
        const repository = this.connection.rawConnection.getRepository(MessagingOutbox);
        const stale = await repository.find({
            where: [
                { deliveredAt: IsNull(), refusedAt: IsNull(), attempts: 0, updatedAt: LessThan(new Date(now - 3 * 60_000)) },
                { deliveredAt: IsNull(), refusedAt: IsNull(), updatedAt: LessThan(new Date(now - 60 * 60_000)) },
            ],
            order: { createdAt: 'ASC' },
            take: 200,
        });
        for (const row of stale) await this.queue.add({ rowId: row.id });
        // A null deliveredAt never matches LessThan, so only delivered rows go.
        await repository.delete({ deliveredAt: LessThan(new Date(now - KEEP_DELIVERED_MS)) });
        return stale.length;
    }
}
