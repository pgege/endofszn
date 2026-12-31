import { Injectable } from '@nestjs/common';
import type { EventPayload } from '@endofszn/messaging-contract';
import { logLine } from '../logging';

const MESSAGING_URL = () => (process.env.MESSAGING_URL ?? 'http://localhost:3104').replace(/\/$/, '');

/** How long a run must take before finishing tells the person (in the bell): long tasks they may have walked away from. */
export const LONG_RUN_MS = 2 * 60_000;

export interface RunPerson {
  userId: string;
  email: string;
  name: string;
}

/**
 * Tells the messaging service that the merchant assistant is waiting for the person (it asked something or needs an
 * approval) or finished a long task, so someone who left the chat hears about it. A failure is logged; it never
 * affects the chat.
 */
@Injectable()
export class MessagingClient {
  async assistantWaiting(store: string, runId: string, payload: EventPayload<'assistant.waiting'>): Promise<void> {
    await this.send({ id: `api:${runId}:waiting`, type: 'assistant.waiting', store, payload });
  }

  async assistantFinished(store: string, runId: string, payload: EventPayload<'assistant.finished'>): Promise<void> {
    await this.send({ id: `api:${runId}:finished`, type: 'assistant.finished', store, payload });
  }

  private async send(event: { id: string; type: string; store: string; payload: { person: RunPerson } }): Promise<void> {
    const body = {
      ...event,
      occurredAt: new Date().toISOString(),
      actor: { kind: 'assistant', userId: event.payload.person.userId, name: `Assistant for ${event.payload.person.name}` },
      subject: { kind: 'chat', id: event.id },
    };
    try {
      const response = await fetch(`${MESSAGING_URL()}/internal/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) logLine('warn', { context: 'messaging', message: `Messaging refused ${event.type} (${response.status}): ${(await response.text()).slice(0, 200)}` });
    } catch (error) {
      logLine('warn', { context: 'messaging', message: `Couldn't tell messaging ${event.type}: ${String(error)}` });
    }
  }
}
