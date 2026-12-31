import { Injectable } from '@nestjs/common';
import { LiveEventsService } from '@endofszn/service-kit';
import type { Summary } from '@endofszn/messaging-contract';
import { PrismaService } from '../database/prisma.service';
import { logLine } from '../logging';

/** The live-update scope commerce streams to one person's open dashboard in one store. */
export const personScope = (store: string, userId: string) => `${store}:person:${userId}`;

/** Each person's dashboard inbox (the bell). */
@Injectable()
export class InboxService {
  constructor(
    private prisma: PrismaService,
    private live: LiveEventsService,
  ) {}

  async add(store: string, userId: string, eventId: string, eventType: string, summary: Summary): Promise<void> {
    const created = await this.prisma.inboxItem.createMany({ data: [{ store, userId, eventId, eventType, title: summary.title, body: summary.body, link: summary.link }], skipDuplicates: true });
    if (!created.count) return;
    const unread = await this.unreadCount(store, userId);
    await this.live
      .publishAs('commerce', personScope(store, userId), 'notification.created', { eventType, title: summary.title, body: summary.body, link: summary.link, unread })
      .catch(error => logLine('warn', { context: 'inbox', message: `Live update failed: ${String(error)}` }));
  }

  async list(store: string, userId: string, options: { skip?: number | null; take?: number | null; unreadOnly?: boolean | null } = {}) {
    const where = { store, userId, archivedAt: null, ...(options.unreadOnly ? { readAt: null } : {}) };
    const take = Math.min(Math.max(options.take ?? 20, 1), 100);
    const [items, totalItems] = await Promise.all([
      this.prisma.inboxItem.findMany({ where, orderBy: { createdAt: 'desc' }, skip: Math.max(options.skip ?? 0, 0), take }),
      this.prisma.inboxItem.count({ where }),
    ]);
    return { items, totalItems };
  }

  unreadCount(store: string, userId: string): Promise<number> {
    return this.prisma.inboxItem.count({ where: { store, userId, archivedAt: null, readAt: null } });
  }

  async markRead(store: string, userId: string, ids: string[] | null | undefined, all: boolean): Promise<number> {
    const result = await this.prisma.inboxItem.updateMany({ where: { store, userId, readAt: null, archivedAt: null, ...(all ? {} : { id: { in: ids ?? [] } }) }, data: { readAt: new Date() } });
    if (result.count) await this.publishCount(store, userId);
    return result.count;
  }

  async archive(store: string, userId: string, ids: string[]): Promise<number> {
    const result = await this.prisma.inboxItem.updateMany({ where: { store, userId, archivedAt: null, id: { in: ids } }, data: { archivedAt: new Date() } });
    if (result.count) await this.publishCount(store, userId);
    return result.count;
  }

  private async publishCount(store: string, userId: string) {
    await this.live.publishAs('commerce', personScope(store, userId), 'notification.read', { unread: await this.unreadCount(store, userId) }).catch(() => undefined);
  }
}
