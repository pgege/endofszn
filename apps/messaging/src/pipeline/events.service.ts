import { BadRequestException, Injectable } from '@nestjs/common';
import { checkEvent, type CheckedEvent, type EventPayload } from '@endofszn/messaging-contract';
import { ZodError } from 'zod';
import { PrismaService } from '../database/prisma.service';
import { Prisma } from '../generated/prisma/client';
import { jobId, QueuesService } from '../queues/queues.service';
import { CommerceClient } from '../stores/commerce.client';
import { RulesService } from './rules.service';

/**
 * Takes in events from the other services: checks each against the catalogue, stores it once (a repeated id is a
 * retry and is ignored), does what the event itself requires (a new store gets its sending domain), and queues it
 * for the rules.
 */
@Injectable()
export class EventsService {
  constructor(
    private prisma: PrismaService,
    private queues: QueuesService,
    private rules: RulesService,
    private commerce: CommerceClient,
  ) {}

  async ingest(input: unknown): Promise<{ id: string; duplicate: boolean }> {
    let event: CheckedEvent;
    try {
      event = checkEvent(input);
    } catch (error) {
      if (error instanceof ZodError) throw new BadRequestException(error.issues.map(issue => `${issue.path.join('.') || 'event'}: ${issue.message}`).join('; '));
      throw error;
    }
    try {
      await this.prisma.event.create({
        data: { id: event.id, store: event.store, type: event.type, actor: event.actor, subject: event.subject ?? Prisma.JsonNull, payload: event.payload as object, occurredAt: new Date(event.occurredAt) },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { id: event.id, duplicate: true };
      throw error;
    }
    await this.apply(event);
    await this.queues.add('notify', 'notify', { eventId: event.id }, { jobId: jobId(event.id) });
    return { id: event.id, duplicate: false };
  }

  /**
   * What an event changes in messaging itself. Store setup talks to the provider and DNS, so it runs as a queued job
   * that retries on its own; the event is already stored, so a producer's retry would find a duplicate.
   */
  private async apply(event: CheckedEvent): Promise<void> {
    if (event.type === 'store.created') {
      await this.rules.ensureBuiltIns((event.payload as EventPayload<'store.created'>).store.code);
      await this.queues.add('domains', 'store', { kind: 'store', eventId: event.id }, { jobId: jobId(`store-${event.id}`) });
    } else if (event.type === 'store.updated') {
      this.commerce.forget((event.payload as EventPayload<'store.updated'>).store.code);
      await this.queues.add('domains', 'store', { kind: 'store', eventId: event.id }, { jobId: jobId(`store-${event.id}`) });
    }
  }
}
