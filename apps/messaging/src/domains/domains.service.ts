import { Injectable, OnModuleInit } from '@nestjs/common';
import type { EventPayload } from '@endofszn/messaging-contract';
import { config } from '../config';
import { PrismaService } from '../database/prisma.service';
import type { Domain } from '../generated/prisma/client';
import { logLine } from '../logging';
import type { EmailProvider, ProviderDomain, Tenant } from '../providers/email-provider';
import { emailProvider } from '../providers/router';
import { jobId, QueuesService } from '../queues/queues.service';
import { CommerceClient, type StoreContext } from '../stores/commerce.client';
import { PlatformDns } from './route53';

/** How long a store's old platform domain keeps working after its address changes. */
const RETIRE_AFTER_DAYS = 90;

/** Store setup jobs are keyed by store so they run once at a time, and removed when done or failed so a later need runs them again. */
const ONCE_PER_STORE = { removeOnComplete: true, removeOnFail: true } as const;

type StoreProfile = EventPayload<'store.created'>['store'];

/** The address an email goes out from, and the Mailgun domain it's sent through. */
export interface ResolvedSender {
  domain: string;
  fromName: string;
  fromAddress: string;
  replyTo: string | null;
  tenant: Tenant;
}

/**
 * Sending domains: EndofSzn's own (`mail.<env>.endofszn.com`), each store's platform domain made at store creation
 * (`<address>.mail.<env>.endofszn.com`, published in our Route 53 zone and verified automatically), and later each
 * store's own domain. Also decides which address a store's email goes out from.
 */
@Injectable()
export class DomainsService implements OnModuleInit {
  readonly provider: EmailProvider = emailProvider();
  private dns = new PlatformDns();

  constructor(
    private prisma: PrismaService,
    private queues: QueuesService,
    private commerce: CommerceClient,
  ) {}

  async onModuleInit(): Promise<void> {
    this.queues.work<{ kind: 'check' | 'sweep' | 'store' | 'existing-store' | 'sync-store'; domainId?: string; eventId?: string; store?: string }>(
      'domains',
      async job => {
        if (job.data.kind === 'sweep') return this.sweep();
        if (job.data.kind === 'store') return this.storeEvent(job.data.eventId!);
        if (job.data.kind === 'existing-store') return this.provisionExisting(job.data.store!);
        if (job.data.kind === 'sync-store') return this.syncStore(job.data.store!);
        await this.check(job.data.domainId!);
      },
      2,
    );
    await this.queues.every('domains', 'domains-sweep', '*/10 * * * *', { kind: 'sweep' });
    await this.queues.add('domains', 'platform', { kind: 'sweep' }, { jobId: 'domains-startup' });
  }

  /** Sets up or updates a store's sending from its store.created or store.updated event. */
  private async storeEvent(eventId: string): Promise<void> {
    const event = await this.prisma.event.findUnique({ where: { id: eventId } });
    if (!event) return;
    if (event.type === 'store.created') {
      const { store, owner } = event.payload as unknown as EventPayload<'store.created'>;
      await this.provisionStore(store, owner.email);
    } else if (event.type === 'store.updated') {
      await this.storeUpdated((event.payload as unknown as EventPayload<'store.updated'>).store);
    }
  }

  /**
   * A store made before messaging existed (or whose setup never ran) has no sender yet: set it up from commerce's
   * details, as at store creation. Queued the first time the store needs it; until it's done, its email goes out from
   * EndofSzn's sender with the store's name.
   */
  private async provisionExisting(code: string): Promise<void> {
    if (await this.prisma.sender.findUnique({ where: { store: code } })) return;
    const store = await this.commerce.store(code);
    const owner = store.team.find(member => member.role === 'owner');
    await this.provisionStore({ code, name: store.name, address: store.address, supportEmail: store.supportEmail, storefrontUrl: store.storefrontUrl }, store.supportEmail ?? owner?.email ?? `hello@${this.storeDomainName(store.address)}`);
  }

  /** Brings a store's platform domain in line with its current address, from commerce's details. */
  private async syncStore(code: string): Promise<void> {
    const store = await this.commerce.store(code);
    await this.storeUpdated({ code, name: store.name, address: store.address, supportEmail: store.supportEmail, storefrontUrl: store.storefrontUrl });
  }

  /** EndofSzn's own domain, created on first start. */
  async ensurePlatform(): Promise<Domain> {
    return this.ensure(null, config.platformDomain, { store: null, subaccount: null });
  }

  /** A new store: its tenant, platform domain, default sender and limits. Safe to run twice. */
  async provisionStore(store: StoreProfile, ownerEmail: string): Promise<void> {
    const existing = await this.prisma.tenant.findUnique({ where: { store: store.code } });
    const tenant = await this.provider.tenant(store.code, existing?.subaccount ?? null);
    await this.prisma.tenant.upsert({ where: { store: store.code }, create: { store: store.code, subaccount: tenant.subaccount }, update: { subaccount: tenant.subaccount } });
    const domain = await this.ensure(store.code, this.storeDomainName(store.address), tenant);
    await this.prisma.sender.upsert({
      where: { store: store.code },
      create: { store: store.code, fromName: store.name, replyTo: store.supportEmail ?? ownerEmail, domainId: domain.id },
      update: {},
    });
    await this.prisma.limits.upsert({ where: { store: store.code }, create: { store: store.code }, update: {} });
  }

  /** A store's details changed: a new address moves its platform domain (the old one works for 90 more days). */
  async storeUpdated(store: StoreProfile): Promise<void> {
    const sender = await this.prisma.sender.findUnique({ where: { store: store.code } });
    if (!sender) return this.provisionStore(store, store.supportEmail ?? `hello@${this.storeDomainName(store.address)}`);
    const name = this.storeDomainName(store.address);
    const current = sender.domainId ? await this.prisma.domain.findUnique({ where: { id: sender.domainId } }) : null;
    if (!sender.replyTo && store.supportEmail) await this.prisma.sender.update({ where: { store: store.code }, data: { replyTo: store.supportEmail } });
    if (!current || current.kind !== 'platform' || current.name === name) return;
    const tenant = await this.tenantOf(store.code);
    const next = await this.ensure(store.code, name, tenant);
    await this.prisma.$transaction([
      this.prisma.sender.update({ where: { store: store.code }, data: { domainId: next.id } }),
      this.prisma.domain.update({ where: { id: current.id }, data: { retireAt: new Date(Date.now() + RETIRE_AFTER_DAYS * 86_400_000) } }),
    ]);
  }

  /**
   * Who a store's email is from: its sender on a verified domain, else its platform domain, else EndofSzn's. A store
   * with no sender yet is set up, and one whose platform domain no longer matches its address (messaging missed the
   * change) is brought in line, both as queued jobs, so this send isn't held up.
   */
  async storeSender(context: StoreContext): Promise<ResolvedSender> {
    const store = context.code;
    const storeName = context.name;
    const sender = await this.prisma.sender.findUnique({ where: { store } });
    if (!sender) await this.queues.add('domains', 'existing-store', { kind: 'existing-store', store }, { jobId: jobId(`existing-store-${store}`), ...ONCE_PER_STORE });
    const tenant = await this.tenantOf(store);
    const chosen = sender?.domainId ? await this.prisma.domain.findUnique({ where: { id: sender.domainId } }) : null;
    if (chosen?.kind === 'platform' && chosen.name !== this.storeDomainName(context.address)) {
      await this.queues.add('domains', 'sync-store', { kind: 'sync-store', store }, { jobId: jobId(`sync-store-${store}`), ...ONCE_PER_STORE });
    }
    const usable = chosen?.status === 'VERIFIED' ? chosen : await this.prisma.domain.findFirst({ where: { store, kind: 'platform', status: 'VERIFIED', retireAt: null } });
    if (!usable) {
      const platform = await this.platformSender();
      return { ...platform, fromName: sender?.fromName ?? storeName, replyTo: sender?.replyTo ?? null };
    }
    return { domain: usable.name, fromName: sender?.fromName ?? storeName, fromAddress: `${sender?.localPart ?? 'hello'}@${usable.name}`, replyTo: sender?.replyTo ?? null, tenant };
  }

  /** EndofSzn's own sender. */
  async platformSender(): Promise<ResolvedSender> {
    return { domain: config.platformDomain, fromName: 'EndofSzn', fromAddress: `noreply@${config.platformDomain}`, replyTo: null, tenant: { store: null, subaccount: null } };
  }

  async tenantOf(store: string | null): Promise<Tenant> {
    if (!store) return { store: null, subaccount: null };
    const row = await this.prisma.tenant.findUnique({ where: { store } });
    return { store, subaccount: row?.subaccount ?? null };
  }

  /** Asks the provider whether a domain's records are in place, and records the answer. */
  async check(domainId: string): Promise<Domain | null> {
    const domain = await this.prisma.domain.findUnique({ where: { id: domainId } });
    if (!domain) return null;
    const tenant = await this.tenantOf(domain.store);
    let result: ProviderDomain;
    try {
      result = await this.provider.verifyDomain(domain.name, tenant);
    } catch (error) {
      logLine('warn', { context: 'domains', message: `Checking ${domain.name} failed: ${String(error)}` });
      return this.prisma.domain.update({ where: { id: domain.id }, data: { lastCheckedAt: new Date() } });
    }
    const status = result.verified ? 'VERIFIED' : domain.status === 'VERIFIED' ? 'FAILED' : domain.status === 'FAILED' ? 'FAILED' : 'PENDING';
    return this.prisma.domain.update({
      where: { id: domain.id },
      data: { status, records: result.records as object[], lastCheckedAt: new Date(), ...(result.verified && !domain.verifiedAt ? { verifiedAt: new Date() } : {}) },
    });
  }

  /** Every 10 minutes: makes sure EndofSzn's domain exists, checks domains still waiting, removes retired ones. */
  async sweep(): Promise<void> {
    if (this.provider.name === 'none') return;
    await this.ensurePlatform();
    const waiting = await this.prisma.domain.findMany({ where: { status: { in: ['PENDING', 'FAILED'] }, retireAt: null } });
    for (const domain of waiting) await this.check(domain.id);
    const retired = await this.prisma.domain.findMany({ where: { retireAt: { lt: new Date() } } });
    for (const domain of retired) {
      await this.provider.removeDomain(domain.name, await this.tenantOf(domain.store));
      await this.prisma.domain.delete({ where: { id: domain.id } });
    }
  }

  storeDomainName(address: string): string {
    return `${address.toLowerCase()}.${config.platformDomain}`;
  }

  /**
   * Creates a platform domain at the provider and in our DNS once; later calls return the stored row. A name another
   * store still holds (an address it gave up, in its 90 days) is taken back from it first: the address, and so the
   * domain, now speaks for the new store, whose mail must never go out through the old store's domain or subaccount.
   */
  private async ensure(store: string | null, name: string, tenant: Tenant): Promise<Domain> {
    const existing = await this.prisma.domain.findUnique({ where: { name } });
    if (existing && existing.store !== store) {
      await this.provider.removeDomain(existing.name, await this.tenantOf(existing.store));
      await this.prisma.domain.delete({ where: { id: existing.id } });
      logLine('info', { context: 'domains', message: `Took ${name} back from ${existing.store ?? 'the platform'} for ${store ?? 'the platform'}` });
    } else if (existing) {
      if (existing.retireAt) return this.prisma.domain.update({ where: { id: existing.id }, data: { retireAt: null } });
      return existing;
    }
    const created = await this.provider.addDomain(name, tenant);
    await this.dns.publish(created.records);
    await this.provider.registerWebhooks(name, `${config.publicUrl}/api/messaging/providers/${this.provider.name}/events`, tenant);
    const row = await this.prisma.domain.upsert({
      where: { name },
      create: { store, name, kind: 'platform', status: created.verified ? 'VERIFIED' : 'PENDING', records: created.records as object[], verifiedAt: created.verified ? new Date() : null },
      update: {},
    });
    if (!created.verified) await this.queues.add('domains', 'check', { kind: 'check', domainId: row.id }, { delay: 60_000 });
    logLine('info', { context: 'domains', message: `Sending domain ${name} ${created.verified ? 'is verified' : 'is waiting for DNS'}` });
    return row;
  }
}
