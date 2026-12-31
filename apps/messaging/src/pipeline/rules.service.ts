import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CATALOGUE, EVENT_TYPES, type BuiltInRule, type CheckedEvent, type EventType, type Recipients } from '@endofszn/messaging-contract';
import { z } from 'zod';
import { PrismaService } from '../database/prisma.service';
import type { Rule } from '../generated/prisma/client';

/** Platform rules are stored with an empty store, so the (store, built-in key) unique index holds. */
export const PLATFORM = '';

const CHANNELS = ['in_app', 'email'] as const;
const FREQUENCIES = ['instant', 'hourly', 'daily'] as const;

/** A store alert as people write it (dashboard, assistant): checked before it's saved. */
export const alertRuleInput = z.object({
  name: z.string().trim().min(1, 'Give the alert a name').max(120),
  eventType: z.enum(EVENT_TYPES as [EventType, ...EventType[]]).refine(type => CATALOGUE[type].alertable, 'People can’t be alerted about this event'),
  recipients: z
    .object({
      roles: z.array(z.enum(['owner', 'staff'])),
      people: z.array(z.string().min(1)).max(50),
      addresses: z.array(z.email('Use a full email address such as support@yourbrand.com')).max(20),
    })
    .refine(r => r.roles.length + r.people.length + r.addresses.length > 0, 'Choose who gets the alert'),
  channels: z.array(z.enum(CHANNELS)).min(1, 'Choose at least one way to be told'),
  frequency: z.enum(FREQUENCIES),
  enabled: z.boolean(),
});
export type AlertRuleInput = z.infer<typeof alertRuleInput>;

@Injectable()
export class RulesService {
  constructor(private prisma: PrismaService) {}

  /** Creates the built-in rules a store (or the platform) is missing; never changes ones people edited. */
  async ensureBuiltIns(store: string): Promise<void> {
    const scope = store === PLATFORM ? 'platform' : 'store';
    const rules = EVENT_TYPES.flatMap(type => CATALOGUE[type].builtIn.filter(rule => rule.scope === scope).map(rule => ({ type, rule })));
    await this.prisma.rule.deleteMany({ where: { store, builtInKey: { not: null, notIn: rules.map(({ rule }) => rule.key) } } });
    if (!rules.length) return;
    await this.prisma.rule.createMany({
      data: rules.map(({ type, rule }) => this.row(store, type, rule)),
      skipDuplicates: true,
    });
  }

  /** The enabled rules that apply to an event: platform rules for platform events, the store's for store events. */
  async forEvent(event: CheckedEvent): Promise<Rule[]> {
    const store = event.store ?? PLATFORM;
    await this.ensureBuiltIns(store);
    return this.prisma.rule.findMany({ where: { store, eventType: event.type, enabled: true }, orderBy: { createdAt: 'asc' } });
  }

  /** A store's alert rules (rules about its team, not the emails it sends shoppers), built-in first. */
  async alerts(store: string): Promise<Rule[]> {
    await this.ensureBuiltIns(store);
    const rules = await this.prisma.rule.findMany({ where: { store }, orderBy: [{ createdAt: 'asc' }] });
    return rules
      .filter(rule => (rule.recipients as Recipients).kind !== 'contact')
      .sort((a, b) => Number(Boolean(b.builtInKey)) - Number(Boolean(a.builtInKey)));
  }

  async create(store: string, input: unknown): Promise<Rule> {
    const value = this.parse(input);
    return this.prisma.rule.create({
      data: { store, name: value.name, eventType: value.eventType, recipients: { kind: 'team', ...value.recipients }, channels: value.channels, frequency: value.frequency, template: 'alert', sender: 'platform', enabled: value.enabled, canDisable: true },
    });
  }

  async update(store: string, id: string, input: unknown): Promise<Rule> {
    const rule = await this.prisma.rule.findFirst({ where: { id, store } });
    if (!rule) throw new NotFoundException('No such alert in this store');
    const value = this.parse(input, rule);
    if (rule.builtInKey) {
      if (!value.enabled && !rule.canDisable) throw new BadRequestException('This alert can’t be switched off');
      const recipients = rule.recipients as Recipients;
      return this.prisma.rule.update({
        where: { id },
        data: { recipients: recipients.kind === 'team' ? { kind: 'team', ...value.recipients } : recipients, channels: value.channels, frequency: value.frequency, enabled: value.enabled },
      });
    }
    return this.prisma.rule.update({
      where: { id },
      data: { name: value.name, eventType: value.eventType, recipients: { kind: 'team', ...value.recipients }, channels: value.channels, frequency: value.frequency, enabled: value.enabled },
    });
  }

  async remove(store: string, id: string): Promise<boolean> {
    const rule = await this.prisma.rule.findFirst({ where: { id, store } });
    if (!rule) throw new NotFoundException('No such alert in this store');
    if (rule.builtInKey) throw new BadRequestException('Built-in alerts can’t be deleted; switch it off instead');
    await this.prisma.rule.delete({ where: { id } });
    return true;
  }

  private parse(input: unknown, existing?: Rule): AlertRuleInput {
    const candidate = existing?.builtInKey ? { ...(input as object), eventType: existing.eventType } : input;
    const result = alertRuleInput.safeParse(candidate);
    if (!result.success) throw new BadRequestException(result.error.issues.map(issue => issue.message).join('; '));
    return result.data;
  }

  private row(store: string, type: EventType, rule: BuiltInRule) {
    return {
      store,
      builtInKey: rule.key,
      name: rule.name,
      eventType: type,
      recipients: rule.recipients,
      channels: rule.channels,
      frequency: rule.frequency,
      template: rule.template,
      sender: rule.sender,
      enabled: rule.enabled,
      canDisable: rule.canDisable,
    };
  }
}
