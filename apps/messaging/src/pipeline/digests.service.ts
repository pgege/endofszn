import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { QueuesService } from '../queues/queues.service';

/**
 * Hourly and daily digests: alerts people chose to get grouped are collected as digest items and sent as one email
 * per person and store, on the hour and at 08:00 UTC.
 */
@Injectable()
export class DigestsService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private queues: QueuesService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.queues.work<{ frequency: 'hourly' | 'daily' }>('digest', job => this.run(job.data.frequency), 1);
    await this.queues.every('digest', 'digest-hourly', '0 * * * *', { frequency: 'hourly' });
    await this.queues.every('digest', 'digest-daily', '0 8 * * *', { frequency: 'daily' });
  }

  async run(frequency: 'hourly' | 'daily', now = new Date()): Promise<number> {
    const waiting = await this.prisma.digestItem.findMany({ where: { frequency, digestKey: null }, orderBy: { createdAt: 'asc' } });
    const groups = new Map<string, typeof waiting>();
    for (const item of waiting) {
      const key = `${item.store}\u0000${item.userId}\u0000${item.email}`;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    const period = frequency === 'hourly' ? now.toISOString().slice(0, 13) : now.toISOString().slice(0, 10);
    for (const items of groups.values()) {
      const { store, userId, email } = items[0];
      const digestKey = `digest:${store}:${userId}:${frequency}:${period}`;
      await this.prisma.$transaction([
        this.prisma.delivery.createMany({ data: [{ store, digestKey, recipient: email.toLowerCase(), recipientUserId: userId, template: 'digest', sender: 'platform', status: 'QUEUED' }], skipDuplicates: true }),
        this.prisma.digestItem.updateMany({ where: { id: { in: items.map(item => item.id) } }, data: { digestKey } }),
      ]);
      const delivery = await this.prisma.delivery.findUniqueOrThrow({ where: { digestKey_recipient: { digestKey, recipient: email.toLowerCase() } } });
      await this.queues.add('send', 'send', { deliveryId: delivery.id }, { jobId: delivery.id });
    }
    return groups.size;
  }
}
