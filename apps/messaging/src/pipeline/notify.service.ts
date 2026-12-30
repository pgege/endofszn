import { Injectable, OnModuleInit } from '@nestjs/common';
import { CATALOGUE, type CheckedEvent, type EventType, type Recipients } from '@endofszn/messaging-contract';
import { PrismaService } from '../database/prisma.service';
import type { Rule } from '../generated/prisma/client';
import { logLine } from '../logging';
import { QueuesService } from '../queues/queues.service';
import { CommerceClient, type TeamMember } from '../stores/commerce.client';
import { InboxService } from './inbox.service';
import { PreferencesService } from './preferences.service';
import { RulesService } from './rules.service';

/** A person or address a rule reaches. Team members have a userId (for the inbox and their preferences). */
interface Recipient {
  email: string;
  userId: string | null;
  name: string | null;
}

/**
 * Turns a stored event into messages: finds the rules that apply, works out who they reach, and creates inbox items,
 * email deliveries (queued for sending) and digest items. Runs as the `notify` queue's jobs, one per event.
 */
@Injectable()
export class NotifyService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private rules: RulesService,
    private preferences: PreferencesService,
    private inbox: InboxService,
    private commerce: CommerceClient,
    private queues: QueuesService,
  ) {}

  onModuleInit(): void {
    this.queues.work<{ eventId: string }>('notify', job => this.notify(job.data.eventId));
  }

  async notify(eventId: string): Promise<void> {
    const row = await this.prisma.event.findUnique({ where: { id: eventId } });
    if (!row) return;
    const event = { ...row, store: row.store, type: row.type as EventType, payload: row.payload } as unknown as CheckedEvent;
    const rules = await this.rules.forEvent(event);
    const summary = CATALOGUE[event.type].summary(event.payload as never);
    for (const rule of rules) {
      const recipients = await this.recipientsOf(rule, event);
      for (const recipient of recipients) {
        if (recipient.userId && event.store) {
          const preference = await this.preferences.effective(event.store, recipient.userId, rule);
          if (preference.inApp) await this.inbox.add(event.store, recipient.userId, event.id, event.type, summary);
          if (!preference.email) continue;
          if (preference.frequency === 'instant') {
            await this.queueDelivery(rule, event, recipient, await this.preferences.sendAfter(event.store, recipient.userId));
          } else {
            await this.prisma.digestItem.createMany({
              data: [{ store: event.store, userId: recipient.userId, email: recipient.email, frequency: preference.frequency, eventId: event.id, title: summary.title, body: summary.body, link: summary.link }],
              skipDuplicates: true,
            });
          }
        } else if ((rule.channels as string[]).includes('email')) {
          await this.queueDelivery(rule, event, recipient, new Date());
        }
      }
    }
  }

  /**
   * Creates the delivery once and queues its send job. A retried notify job finds the delivery already there and
   * queues it again if it's still waiting (the job id makes that a no-op when the first queueing worked).
   */
  private async queueDelivery(rule: Rule, event: CheckedEvent, recipient: Recipient, sendAfter: Date): Promise<void> {
    const recipientEmail = recipient.email.toLowerCase();
    await this.prisma.delivery.createMany({
      data: [{ store: event.store, eventId: event.id, ruleId: rule.id, recipient: recipientEmail, recipientUserId: recipient.userId, template: rule.template, sender: rule.sender, status: 'QUEUED', sendAfter }],
      skipDuplicates: true,
    });
    const delivery = await this.prisma.delivery.findUniqueOrThrow({ where: { eventId_ruleId_recipient: { eventId: event.id, ruleId: rule.id, recipient: recipientEmail } } });
    if (delivery.status !== 'QUEUED') return;
    await this.queues.add('send', 'send', { deliveryId: delivery.id }, { jobId: delivery.id, delay: Math.max(0, delivery.sendAfter.getTime() - Date.now()) });
  }

  private async recipientsOf(rule: Rule, event: CheckedEvent): Promise<Recipient[]> {
    const recipients = rule.recipients as Recipients;
    const payload = event.payload as Record<string, any>;
    switch (recipients.kind) {
      case 'contact': {
        const email = payload.customer?.email ?? payload.email;
        const name = payload.customer?.firstName ?? payload.name ?? null;
        return email ? [{ email, userId: null, name }] : [];
      }
      case 'subjectPerson':
        return payload.person ? [{ email: payload.person.email, userId: payload.person.userId, name: payload.person.name }] : [];
      case 'team': {
        if (!event.store) return [];
        let team: TeamMember[];
        try {
          team = (await this.commerce.store(event.store)).team;
        } catch (error) {
          logLine('warn', { context: 'notify', message: `Couldn't read ${event.store}'s team: ${String(error)}` });
          throw error;
        }
        const members = team.filter(member => recipients.roles.includes(member.role) || recipients.people.includes(member.userId));
        const outside = recipients.addresses.filter(address => !members.some(member => member.email.toLowerCase() === address.toLowerCase()));
        return [...members.map(member => ({ email: member.email, userId: member.userId, name: member.name })), ...outside.map(email => ({ email, userId: null, name: null }))];
      }
    }
  }
}
