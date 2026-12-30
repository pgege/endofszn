import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import type { EventEnvelope, EventPayload, EventType } from '@endofszn/messaging-contract';
import { EventBus, ID, JobQueue, JobQueueService, Logger, RequestContext, TransactionalConnection, VendureEvent } from '@vendure/core';
import { randomUUID } from 'node:crypto';
import { IsNull, LessThan } from 'typeorm';
import { MessagingOutbox } from './messaging-outbox.entity';

const MESSAGING_URL = () => (process.env.MESSAGING_URL ?? 'http://localhost:3104').replace(/\/$/, '');
const QUEUE = 'messaging-outbox';

/** Published (after the transaction commits) when an outbox row is written, so its delivery is queued then. */
export class MessagingOutboxWritten extends VendureEvent {
    constructor(
        public ctx: RequestContext,
        public rowId: ID,
    ) {
        super();
    }
}

export interface OutboxInput<T extends EventType> {
    type: T;
    store: string | null;
    actor: EventEnvelope['actor'];
    subject: EventEnvelope['subject'];
    payload: EventPayload<T>;
}

/**
 * Commerce's side of the messaging pipeline. Producers write events here inside the transaction of the change; a
 * job sends each one to the messaging service with retries (backoff up to hours), and a sweep re-queues any row a
 * crash left behind. Commerce never sends email itself.
 */
@Injectable()
export class MessagingOutboxService implements OnApplicationBootstrap {
    private queue: JobQueue<{ rowId: ID }>;

    constructor(
        private connection: TransactionalConnection,
        private jobQueues: JobQueueService,
        private eventBus: EventBus,
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        this.queue = await this.jobQueues.createQueue({ name: QUEUE, process: job => this.deliver(job.data.rowId) });
        this.eventBus.ofType(MessagingOutboxWritten).subscribe(event => {
            void this.queue.add({ rowId: event.rowId }).catch(error => Logger.warn(`Couldn't queue outbox row ${event.rowId}: ${String(error)}`, 'Messaging'));
        });
    }

    /** Writes an event in the caller's transaction (pass the event's ctx). */
    async write<T extends EventType>(ctx: RequestContext, input: OutboxInput<T>): Promise<void> {
        const eventId = `commerce:${randomUUID()}`;
        const envelope = { id: eventId, type: input.type, store: input.store, occurredAt: new Date().toISOString(), actor: input.actor, subject: input.subject, payload: input.payload };
        const row = await this.connection.getRepository(ctx, MessagingOutbox).save(new MessagingOutbox({ eventId, type: input.type, envelope, deliveredAt: null, attempts: 0, lastError: null }));
        await this.eventBus.publish(new MessagingOutboxWritten(ctx, row.id));
    }

    /** Sends one row to messaging; throws to have the job retried. */
    async deliver(rowId: ID): Promise<void> {
        const repository = this.connection.rawConnection.getRepository(MessagingOutbox);
        const row = await repository.findOne({ where: { id: rowId } });
        if (!row || row.deliveredAt) return;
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
        await repository.update({ id: row.id }, { attempts: row.attempts + 1, lastError: detail });
        // Messaging refusing the event itself (400) won't change on retry: it's a producer bug, logged loudly.
        if (response.status === 400) {
            Logger.error(`Messaging refused outbox event ${row.eventId} (${row.type}): ${detail}`, 'Messaging');
            return;
        }
        throw new Error(`Messaging didn't take outbox event ${row.eventId}: ${detail}`);
    }

    /**
     * Every minute: a row never tried a few minutes after it was written (a crash between commit and queueing) is
     * queued; a row whose job gave up is tried again hourly. Rows a job is still retrying are left to it.
     */
    async sweep(): Promise<number> {
        const now = Date.now();
        const stale = await this.connection.rawConnection.getRepository(MessagingOutbox).find({
            where: [
                { deliveredAt: IsNull(), attempts: 0, updatedAt: LessThan(new Date(now - 3 * 60_000)) },
                { deliveredAt: IsNull(), updatedAt: LessThan(new Date(now - 60 * 60_000)) },
            ],
            order: { createdAt: 'ASC' },
            take: 200,
        });
        for (const row of stale) await this.queue.add({ rowId: row.id });
        return stale.length;
    }
}
