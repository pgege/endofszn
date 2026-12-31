import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { config } from '../config';
import { PrismaService } from '../database/prisma.service';
import { DomainsService } from '../domains/domains.service';
import { logLine } from '../logging';
import type { ProviderEvent } from '../providers/email-provider';
import { PLATFORM } from '../pipeline/rules.service';

/** How long a webhook's id is remembered, to ignore the provider's retries of it. */
const SEEN_SECONDS = 24 * 3600;

/**
 * What the provider tells us happened to each email. Updates the delivery, and stops future email to addresses that
 * bounced for good or reported spam (the provider's own suppression list does the same on its side).
 */
@Injectable()
export class WebhooksService implements OnModuleDestroy {
  private redis = new Redis({ ...config.redis, lazyConnect: true, maxRetriesPerRequest: 2 });

  constructor(
    private prisma: PrismaService,
    private domains: DomainsService,
  ) {}

  /** Checks and applies one webhook; false when it was a repeat. Throws ProviderError('refused') when it isn't genuine. */
  async receive(body: unknown): Promise<boolean> {
    const event = this.domains.provider.parseWebhook(body);
    if (!event) return true;
    const key = `messaging:webhook:${event.eventId}`;
    const fresh = await this.redis.set(key, '1', 'EX', SEEN_SECONDS, 'NX');
    if (!fresh) return false;
    try {
      await this.apply(event);
    } catch (error) {
      // Not applied, so not seen: the provider's retry of this webhook must get through.
      await this.redis.del(key).catch(() => undefined);
      throw error;
    }
    return true;
  }

  private async apply(event: ProviderEvent): Promise<void> {
    const delivery = event.deliveryId
      ? await this.prisma.delivery.findUnique({ where: { id: event.deliveryId } })
      : event.providerMessageId
        ? await this.prisma.delivery.findFirst({ where: { providerMessageId: event.providerMessageId } })
        : null;
    if (!delivery) {
      logLine('info', { context: 'webhooks', message: `No delivery for a ${event.kind} event (${event.providerMessageId ?? 'no message id'})` });
      return;
    }
    const at = event.at;
    switch (event.kind) {
      case 'delivered':
        await this.prisma.delivery.update({ where: { id: delivery.id }, data: { status: delivery.status === 'SENT' || delivery.status === 'DEFERRED' ? 'DELIVERED' : delivery.status, deliveredAt: at } });
        break;
      case 'deferred':
        await this.prisma.delivery.update({ where: { id: delivery.id }, data: { status: delivery.status === 'SENT' ? 'DEFERRED' : delivery.status, error: event.detail } });
        break;
      case 'opened':
        if (!delivery.openedAt) await this.prisma.delivery.update({ where: { id: delivery.id }, data: { openedAt: at } });
        break;
      case 'clicked':
        await this.prisma.delivery.update({ where: { id: delivery.id }, data: { clickedAt: delivery.clickedAt ?? at, openedAt: delivery.openedAt ?? at } });
        break;
      case 'bounced':
      case 'complained':
      case 'unsubscribed': {
        const reason = event.kind === 'bounced' ? 'bounce' : event.kind === 'complained' ? 'complaint' : 'unsubscribe';
        await this.prisma.$transaction([
          this.prisma.delivery.update({ where: { id: delivery.id }, data: { status: event.kind === 'bounced' ? 'BOUNCED' : event.kind === 'complained' ? 'COMPLAINED' : delivery.status, error: event.detail } }),
          this.prisma.suppression.upsert({
            where: { store_address: { store: delivery.store ?? PLATFORM, address: delivery.recipient } },
            create: { store: delivery.store ?? PLATFORM, address: delivery.recipient, reason },
            update: {},
          }),
        ]);
        break;
      }
    }
  }

  async onModuleDestroy() {
    await this.redis.quit().catch(() => undefined);
  }
}
