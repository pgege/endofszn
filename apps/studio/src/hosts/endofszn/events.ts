import { LiveEventsService } from '@endofszn/service-kit';
import { STUDIO_INTERNAL_HEADER } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import { config } from './config';
import { EventSink, type VersionActivity } from '../../engine/ports';

@Injectable()
export class CommerceEvents extends EventSink {
  constructor(private readonly events: LiveEventsService) {
    super();
  }

  async version(activity: VersionActivity): Promise<void> {
    const response = await fetch(`${config.commerceUrl}/internal/studio/activity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [STUDIO_INTERNAL_HEADER]: config.internalKey },
      body: JSON.stringify({ store: activity.store, design: activity.design.id, designName: activity.design.name, version: activity.version, actor: activity.actor }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Commerce answered ${response.status}`);
  }

  async live(store: string, type: string, data: Record<string, unknown>): Promise<void> {
    await this.events.publishAs('commerce', `${store}:admin`, type, data);
  }
}
