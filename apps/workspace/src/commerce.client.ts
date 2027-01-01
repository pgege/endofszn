import { Injectable } from '@nestjs/common';
import { buildClientSchema, getIntrospectionQuery, printSchema, type IntrospectionQuery } from 'graphql';
import { config } from './config';

/** Who an assistant session acts for, as commerce knows it. */
export interface SessionOwner {
  conversation: string;
  store: string;
  actor: string;
  userId: string;
  /** The person's name, for authors and logs. */
  name: string;
  /** Whether they may change storefront designs (store owners). */
  canEditDesigns: boolean;
}

@Injectable()
export class CommerceClient {
  /** The chat, store and person behind an assistant session; null when it isn't a live one. */
  async inspect(session: string): Promise<SessionOwner | null> {
    const response = await fetch(`${config.commerceUrl}/internal/assistant-sessions/inspect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': config.internalKey },
      body: JSON.stringify({ session }),
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 404 || response.status === 401) return null;
    if (!response.ok) throw new Error(`commerce answered ${response.status} inspecting a session`);
    return (await response.json()) as SessionOwner;
  }

  /** Tells commerce about design work done outside its API (pushes from computers), for the activity log and live updates. */
  async designActivity(activity: { store: string; actingFor: string; run: string; design: string; action: 'pushed'; changeRequest: number; title: string; commit: string; failed: string[] }): Promise<void> {
    const response = await fetch(`${config.commerceUrl}/internal/designs/activity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': config.internalKey },
      body: JSON.stringify(activity),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`commerce answered ${response.status}`);
  }

  /**
   * A preview build finished for a store (ready or failed): commerce tells the store's open dashboards, whose design
   * pages ask again for the preview they show.
   */
  async designPreviewBuilt(store: string): Promise<void> {
    const response = await fetch(`${config.commerceUrl}/internal/designs/previews`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': config.internalKey },
      body: JSON.stringify({ store }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`commerce answered ${response.status}`);
  }

  /** A background task in a chat started or ended: commerce tells the chat's person live (their status line). */
  async assistantTask(conversation: string, task: { number: number; kind: string; label: string; status: string; summary?: string; startedAt: string; finishedAt?: string }): Promise<void> {
    const response = await fetch(`${config.commerceUrl}/internal/assistant-chats/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': config.internalKey },
      body: JSON.stringify({ conversation, task }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`commerce answered ${response.status}`);
  }

  /** Records that the assistant read a skill in a run (commerce links the run's changes to it). */
  async skillUsed(use: { session: string; skill: string; title: string; audiences: string[]; runId: string }): Promise<void> {
    const response = await fetch(`${config.commerceUrl}/internal/assistant-skill-uses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': config.internalKey },
      body: JSON.stringify(use),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`commerce answered ${response.status}`);
  }

  /** The Admin API's schema as SDL, for generating the agents' command-line tool. */
  async adminSchema(): Promise<string> {
    const response = await fetch(`${config.commerceUrl}/admin-api`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: getIntrospectionQuery() }),
      signal: AbortSignal.timeout(20000),
    });
    const body = (await response.json()) as { data?: IntrospectionQuery; errors?: Array<{ message: string }> };
    if (!body.data) throw new Error(`commerce's schema couldn't be read: ${body.errors?.[0]?.message ?? response.status}`);
    return printSchema(buildClientSchema(body.data));
  }
}
