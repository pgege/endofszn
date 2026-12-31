import { Injectable } from '@nestjs/common';
import { CATALOGUE, EVENT_TYPES, type Recipients } from '@endofszn/messaging-contract';
import type {
  AlertRule as AlertRuleType,
  EmailDelivery as EmailDeliveryType,
  EmailDeliveryStatus,
  EmailDomain as EmailDomainType,
  EmailDomainStatus,
  MutationResolvers,
  Notification as NotificationType,
  NotificationChannel,
  NotificationFrequency,
  QueryResolvers,
  StoreTeamRole,
} from '@endofszn/messaging-contract';
import type { Delivery, Domain, InboxItem, Rule } from '../generated/prisma/client';
import { requirePlatformAdmin, storeOf, type Caller } from '../internal/caller';
import { InboxService } from '../pipeline/inbox.service';
import { PreferencesService } from '../pipeline/preferences.service';
import { RulesService } from '../pipeline/rules.service';
import { PlatformSettingsService } from '../platform/platform-settings.service';
import { SendingSettingsService } from '../sending/sending-settings.service';
import type { DnsRecord } from '../providers/email-provider';

const upper = <T extends string>(value: string) => value.toUpperCase() as T;
const lower = (value: string) => value.toLowerCase();

const notification = (row: InboxItem): NotificationType => ({ id: row.id, eventType: row.eventType, title: row.title, body: row.body, link: row.link, createdAt: row.createdAt, readAt: row.readAt });

function alertRule(row: Rule): AlertRuleType {
  const recipients = row.recipients as Recipients;
  return {
    id: row.id,
    name: row.name,
    eventType: row.eventType,
    recipients: recipients.kind === 'team' ? { roles: recipients.roles.map(role => upper<StoreTeamRole>(role)), people: recipients.people, addresses: recipients.addresses } : { roles: [], people: [], addresses: [] },
    channels: (row.channels as string[]).map(channel => upper<NotificationChannel>(channel)),
    frequency: upper<NotificationFrequency>(row.frequency),
    enabled: row.enabled,
    builtIn: Boolean(row.builtInKey),
  };
}

const domain = (row: Domain): EmailDomainType => ({
  id: row.id,
  name: row.name,
  kind: upper(row.kind),
  status: row.status as EmailDomainStatus,
  records: (row.records as unknown as DnsRecord[]).map(record => ({ type: record.type, host: record.host, value: record.value, valid: record.valid })),
  verifiedAt: row.verifiedAt,
  lastCheckedAt: row.lastCheckedAt,
});

const delivery = (row: Delivery & { event?: { type: string } | null }): EmailDeliveryType => ({
  id: row.id,
  recipient: row.recipient,
  subject: row.subject,
  eventType: row.event?.type ?? (row.digestKey ? 'digest' : null),
  status: row.status as EmailDeliveryStatus,
  sentAt: row.sentAt,
  openedAt: row.openedAt,
  clickedAt: row.clickedAt,
  error: row.testMode && row.status !== 'FAILED' ? 'Sent in test mode: not delivered outside production' : row.error,
  createdAt: row.createdAt,
});

/** Turns schema input (upper-case enums) into what the services take. */
const alertInput = (input: { name: string; eventType: string; recipients: { roles: string[]; people: string[]; addresses: string[] }; channels: string[]; frequency: string; enabled: boolean }) => ({
  ...input,
  recipients: { ...input.recipients, roles: input.recipients.roles.map(lower) },
  channels: input.channels.map(lower),
  frequency: lower(input.frequency),
});

/**
 * The messaging GraphQL's resolvers: thin, each one calls a service. The store and person always come from the
 * caller (commerce's headers), never from arguments, so no call can reach another store or another person's inbox.
 */
@Injectable()
export class MessagingResolvers {
  constructor(
    private inbox: InboxService,
    private preferences: PreferencesService,
    private rules: RulesService,
    private sending: SendingSettingsService,
    private platform: PlatformSettingsService,
  ) {}

  get query(): QueryResolvers<Caller> {
    return {
      notifications: async (_root, { options }, caller) => {
        const page = await this.inbox.list(storeOf(caller), caller.person.userId, options ?? {});
        return { items: page.items.map(notification), totalItems: page.totalItems };
      },
      unreadNotificationCount: (_root, _args, caller) => this.inbox.unreadCount(storeOf(caller), caller.person.userId),
      notificationEventTypes: () => EVENT_TYPES.filter(type => CATALOGUE[type].alertable).map(type => ({ type, label: CATALOGUE[type].label, description: CATALOGUE[type].description })),
      notificationSettings: async (_root, _args, caller) => {
        const settings = await this.preferences.settings(storeOf(caller), caller.person.userId);
        return { preferences: settings.preferences.map(p => ({ ...p, frequency: upper<NotificationFrequency>(p.frequency) })), quietHours: settings.quietHours };
      },
      alertRules: async (_root, _args, caller) => (await this.rules.alerts(storeOf(caller))).map(alertRule),
      emailSending: async (_root, _args, caller) => {
        const overview = await this.sending.overview(storeOf(caller));
        return { sender: overview.sender, domains: overview.domains.map(domain), limits: overview.limits };
      },
      emailDeliveries: async (_root, { options }, caller) => {
        const page = await this.sending.deliveries(storeOf(caller), options ?? {});
        return { items: page.items.map(delivery), totalItems: page.totalItems };
      },
      platformMessagingSettings: (_root, _args, caller) => {
        requirePlatformAdmin(caller);
        return this.platform.get();
      },
    };
  }

  get mutation(): MutationResolvers<Caller> {
    return {
      markNotificationsRead: (_root, { ids, all }, caller) => this.inbox.markRead(storeOf(caller), caller.person.userId, ids, Boolean(all)),
      archiveNotifications: (_root, { ids }, caller) => this.inbox.archive(storeOf(caller), caller.person.userId, ids),
      setNotificationPreference: async (_root, { input }, caller) => {
        const saved = await this.preferences.set(storeOf(caller), caller.person.userId, { ...input, frequency: lower(input.frequency) });
        return { ...saved, frequency: upper<NotificationFrequency>(saved.frequency) };
      },
      setQuietHours: async (_root, { input }, caller) => {
        const settings = await this.preferences.setQuietHours(storeOf(caller), caller.person.userId, input ?? null);
        return { preferences: settings.preferences.map(p => ({ ...p, frequency: upper<NotificationFrequency>(p.frequency) })), quietHours: settings.quietHours };
      },
      createAlertRule: async (_root, { input }, caller) => alertRule(await this.rules.create(storeOf(caller), alertInput(input))),
      updateAlertRule: async (_root, { id, input }, caller) => alertRule(await this.rules.update(storeOf(caller), id, alertInput(input))),
      deleteAlertRule: (_root, { id }, caller) => this.rules.remove(storeOf(caller), id),
      updateEmailSender: (_root, { input }, caller) => this.sending.updateSender(storeOf(caller), input),
      updatePlatformMessagingSettings: (_root, { input }, caller) => {
        requirePlatformAdmin(caller);
        return this.platform.update(input);
      },
    };
  }
}
