import { Injectable, OnModuleInit } from '@nestjs/common';
import { builtInTemplate, render, type EmailBrand, type Footer } from '@endofszn/email';
import { CATALOGUE, type EventType } from '@endofszn/messaging-contract';
import { DelayedError, type Job } from 'bullmq';
import { config, deliverable } from '../config';
import { PrismaService } from '../database/prisma.service';
import { DomainsService, type ResolvedSender } from '../domains/domains.service';
import type { Delivery, Event } from '../generated/prisma/client';
import { logLine } from '../logging';
import { ProviderError } from '../providers/email-provider';
import { QueuesService } from '../queues/queues.service';
import { CommerceClient, type StoreContext } from '../stores/commerce.client';
import { PLATFORM } from '../pipeline/rules.service';

const ACTIONS: Record<string, string> = {
  'sign-up': 'confirm your email and finish signing up',
  'sign-in': 'sign in',
  'forgot-password': 'reset your password',
  'verify-email': 'confirm your email address',
  'admin-created': 'sign in for the first time',
};

/**
 * Sends one delivery: checks the address isn't suppressed, works out the sender, renders the template in the right
 * brand, and hands it to the provider. Runs as the `send` queue's jobs; a provider hiccup is retried with backoff.
 */
@Injectable()
export class SendService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private domains: DomainsService,
    private commerce: CommerceClient,
    private queues: QueuesService,
  ) {}

  onModuleInit(): void {
    this.queues.work<{ deliveryId: string }>('send', job => this.process(job), 10);
  }

  private async process(job: Job<{ deliveryId: string }>): Promise<void> {
    const delivery = await this.prisma.delivery.findUnique({ where: { id: job.data.deliveryId }, include: { event: true } });
    if (!delivery || delivery.status !== 'QUEUED') return;
    if (delivery.sendAfter.getTime() > Date.now() + 1000) {
      await job.moveToDelayed(delivery.sendAfter.getTime(), job.token);
      throw new DelayedError();
    }
    try {
      await this.send(delivery, delivery.event);
    } catch (error) {
      const final = !(error instanceof ProviderError && error.kind === 'transient') || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await this.prisma.delivery.update({ where: { id: delivery.id }, data: { attempts: { increment: 1 }, error: String((error as Error).message).slice(0, 500), ...(final ? { status: 'FAILED' } : {}) } });
      if (!final) throw error;
      logLine('error', { context: 'send', message: `Delivery ${delivery.id} failed: ${(error as Error).message}`, store: delivery.store });
    }
    await this.forgetSecrets(delivery.event);
  }

  /**
   * A sign-in code (or a new account's temporary password) is kept only until its email is sent or given up on, so
   * the database never holds codes that still work.
   */
  private async forgetSecrets(event: Event | null): Promise<void> {
    if (event?.type !== 'auth.code') return;
    const payload = event.payload as Record<string, unknown>;
    if (payload.code === null) return;
    await this.prisma.event.update({ where: { id: event.id }, data: { payload: { ...payload, code: null } } });
  }

  /**
   * The store whose brand a shopper's code wears: only for the shopper pool, only a store that exists. Anyone calling
   * Cognito can name a store, so this picks colours and a sender name and nothing else; the email stays platform email.
   */
  private async brandStore(delivery: Delivery, event: Event | null): Promise<StoreContext | null> {
    if (delivery.sender !== 'brand' || event?.type !== 'auth.code') return null;
    const payload = event.payload as { pool?: string; brandStore?: string | null };
    if (payload.pool !== 'shopper' || !payload.brandStore) return null;
    return this.commerce.storeIfExists(payload.brandStore);
  }

  async send(delivery: Delivery, event: Event | null): Promise<void> {
    const suppressed = await this.prisma.suppression.findUnique({ where: { store_address: { store: delivery.store ?? PLATFORM, address: delivery.recipient } } });
    if (suppressed) {
      await this.prisma.delivery.update({ where: { id: delivery.id }, data: { status: 'SUPPRESSED', error: `The address ${suppressed.reason === 'complaint' ? 'reported spam' : suppressed.reason === 'bounce' ? 'bounced before' : 'unsubscribed'}` } });
      return;
    }
    // Which store the email speaks for: the store it belongs to, or the store a shopper's code is branded as.
    const store = delivery.store ? await this.commerce.store(delivery.store) : await this.brandStore(delivery, event);
    const asStore = Boolean(store) && (delivery.sender === 'store' || delivery.sender === 'brand');
    const sender = asStore && store ? await this.domains.storeSender(store.code, store.name) : await this.domains.platformSender();
    const built = builtInTemplate(delivery.template);
    const data = await this.dataFor(delivery, event, store, sender);
    const platform = await this.prisma.platformSettings.findUnique({ where: { id: 1 } });
    const footer: Footer = {
      kind: 'transactional',
      reason: built.reason,
      businessAddress: asStore ? (store?.businessAddress ?? null) : (platform?.businessAddress ?? null),
    };
    const brand: EmailBrand | null = asStore ? (store?.brand ?? null) : null;
    const email = await render({ template: built.template, brand, senderName: sender.fromName, data, adminOrigin: config.adminOrigin, footer });
    // Test mode exists only at the provider; the local provider delivers everything to Mailpit, which emails nobody.
    const testMode = this.domains.provider.name !== 'local' && !deliverable(delivery.recipient);
    const { providerMessageId } = await this.domains.provider.send({
      domain: sender.domain,
      from: { name: sender.fromName, address: sender.fromAddress },
      to: delivery.recipient,
      replyTo: sender.replyTo,
      subject: email.subject,
      html: email.html,
      text: email.text,
      tags: [delivery.template, ...(event ? [event.type] : [])],
      variables: { delivery: delivery.id, ...(delivery.store ? { store: delivery.store } : {}) },
      testMode,
      tenant: sender.tenant,
    });
    await this.prisma.delivery.update({ where: { id: delivery.id }, data: { status: 'SENT', subject: email.subject, providerMessageId, sentAt: new Date(), testMode, attempts: { increment: 1 }, error: null } });
  }

  /** The values a template's merge tags and data blocks read. */
  private async dataFor(delivery: Delivery, event: Event | null, store: StoreContext | null, sender: ResolvedSender): Promise<Record<string, unknown>> {
    const member = store?.team.find(person => person.userId === delivery.recipientUserId);
    const payload = (event?.payload ?? {}) as Record<string, any>;
    const firstName = member?.name.split(' ')[0] ?? payload.customer?.firstName ?? payload.name?.split?.(' ')[0] ?? null;
    const base: Record<string, unknown> = {
      store: store ? { name: store.name, url: store.storefrontUrl } : { name: 'EndofSzn', url: config.adminOrigin },
      recipient: { firstName, email: delivery.recipient },
      senderName: sender.fromName,
    };
    if (delivery.digestKey) {
      const items = await this.prisma.digestItem.findMany({ where: { digestKey: delivery.digestKey }, orderBy: { createdAt: 'asc' } });
      return { ...base, items: items.map(item => ({ title: item.title, body: item.body, link: item.link })), count: items.length, period: delivery.digestKey.includes(':hourly:') ? 'hour' : 'day' };
    }
    if (!event) return base;
    const summary = CATALOGUE[event.type as EventType].summary(payload as never);
    return { ...base, ...payload, event: summary, action: ACTIONS[payload.trigger] ?? 'continue' };
  }
}
