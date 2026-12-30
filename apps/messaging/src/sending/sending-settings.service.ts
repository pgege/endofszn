import { BadRequestException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../database/prisma.service';
import { DomainsService } from '../domains/domains.service';
import { CommerceClient } from '../stores/commerce.client';

const senderInput = z.object({
  fromName: z
    .string()
    .trim()
    .min(1, 'Give the sender a name, such as your store’s')
    .max(80)
    .refine(name => !/[\r\n<>@]/.test(name), 'Use a plain name without email addresses or angle brackets'),
  replyTo: z.email('Use a full email address for replies').nullish(),
});

/** A store's sender, domains and limits as people see them in Settings > Email sending. */
@Injectable()
export class SendingSettingsService {
  constructor(
    private prisma: PrismaService,
    private domains: DomainsService,
    private commerce: CommerceClient,
  ) {}

  async overview(store: string) {
    const context = await this.commerce.store(store);
    const [resolved, domains, limits] = await Promise.all([
      this.domains.storeSender(store, context.name),
      this.prisma.domain.findMany({ where: { store, retireAt: null }, orderBy: { createdAt: 'asc' } }),
      this.prisma.limits.findUnique({ where: { store } }),
    ]);
    return {
      sender: { fromName: resolved.fromName, fromAddress: resolved.fromAddress, replyTo: resolved.replyTo },
      domains,
      limits: limits ?? { dailyCampaignCap: 500, warmupStage: 1, campaignsPaused: false, pausedReason: null },
    };
  }

  async updateSender(store: string, input: unknown) {
    const result = senderInput.safeParse(input);
    if (!result.success) throw new BadRequestException(result.error.issues.map(issue => issue.message).join('; '));
    const context = await this.commerce.store(store);
    const existing = await this.prisma.sender.findUnique({ where: { store } });
    const domain = existing?.domainId ?? (await this.prisma.domain.findFirst({ where: { store, kind: 'platform', retireAt: null } }))?.id ?? null;
    await this.prisma.sender.upsert({
      where: { store },
      create: { store, fromName: result.data.fromName, replyTo: result.data.replyTo ?? null, domainId: domain },
      update: { fromName: result.data.fromName, replyTo: result.data.replyTo ?? null },
    });
    const resolved = await this.domains.storeSender(store, context.name);
    return { fromName: resolved.fromName, fromAddress: resolved.fromAddress, replyTo: resolved.replyTo };
  }

  async deliveries(store: string, options: { skip?: number | null; take?: number | null; status?: string | null; recipient?: string | null } = {}) {
    const where = { store, ...(options.status ? { status: options.status } : {}), ...(options.recipient ? { recipient: options.recipient.toLowerCase() } : {}) };
    const [items, totalItems] = await Promise.all([
      this.prisma.delivery.findMany({ where, orderBy: { createdAt: 'desc' }, skip: Math.max(options.skip ?? 0, 0), take: Math.min(Math.max(options.take ?? 20, 1), 100), include: { event: { select: { type: true } } } }),
      this.prisma.delivery.count({ where }),
    ]);
    return { items, totalItems };
  }
}
