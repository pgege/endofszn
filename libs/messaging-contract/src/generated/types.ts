// Generated from src/schema.graphql by `yarn codegen`. Do not edit.
import type { GraphQLResolveInfo, GraphQLScalarType, GraphQLScalarTypeConfig } from 'graphql';
export type Maybe<T> = T | null;
export type InputMaybe<T> = T | null;
export type RequireFields<T, K extends keyof T> = Omit<T, K> & { [P in K]-?: NonNullable<T[P]> };
/** All built-in and custom scalars, mapped to their actual values */
export type Scalars = {
  ID: { input: string; output: string; }
  String: { input: string; output: string; }
  Boolean: { input: boolean; output: boolean; }
  Int: { input: number; output: number; }
  Float: { input: number; output: number; }
  DateTime: { input: Date | string; output: Date | string; }
  JSON: { input: unknown; output: unknown; }
};

/** Who a store alert goes to. */
export type AlertRecipients = {
  __typename?: 'AlertRecipients';
  /** These email addresses, such as a shared support inbox. */
  addresses: Array<Scalars['String']['output']>;
  /** These team members, by user id. */
  people: Array<Scalars['String']['output']>;
  /** Everyone with these roles. */
  roles: Array<StoreTeamRole>;
};

/** Who a store alert goes to. */
export type AlertRecipientsInput = {
  /** Email addresses outside the team, such as support@yourbrand.com. */
  addresses: Array<Scalars['String']['input']>;
  /** Team members by user id. */
  people: Array<Scalars['String']['input']>;
  /** Everyone with these roles. */
  roles: Array<StoreTeamRole>;
};

/** A store-wide rule: when an event happens, who is told and how. */
export type AlertRule = {
  __typename?: 'AlertRule';
  /** Built in rules exist in every store; they can be changed or switched off, never deleted. */
  builtIn: Scalars['Boolean']['output'];
  channels: Array<NotificationChannel>;
  enabled: Scalars['Boolean']['output'];
  /** The event's name, such as order.paid. */
  eventType: Scalars['String']['output'];
  frequency: NotificationFrequency;
  id: Scalars['String']['output'];
  /** A name people recognise, such as New orders to owners. */
  name: Scalars['String']['output'];
  recipients: AlertRecipients;
};

/** A new store alert, or changes to one. */
export type AlertRuleInput = {
  /** IN_APP, EMAIL or both. Outside addresses only get email. */
  channels: Array<NotificationChannel>;
  /** Whether the alert is on. */
  enabled: Scalars['Boolean']['input'];
  /** The event's name, from notificationEventTypes. */
  eventType: Scalars['String']['input'];
  /** For email: INSTANT, or HOURLY or DAILY digests. */
  frequency: NotificationFrequency;
  /** A name people recognise. */
  name: Scalars['String']['input'];
  /** Who gets the alert: roles, team members and outside addresses. */
  recipients: AlertRecipientsInput;
};

/** One email the store sent, and what happened to it. */
export type EmailDelivery = {
  __typename?: 'EmailDelivery';
  clickedAt: Maybe<Scalars['DateTime']['output']>;
  createdAt: Scalars['DateTime']['output'];
  /** Why it bounced or failed. */
  error: Maybe<Scalars['String']['output']>;
  /** The event that caused it, such as order.paid. */
  eventType: Maybe<Scalars['String']['output']>;
  id: Scalars['String']['output'];
  openedAt: Maybe<Scalars['DateTime']['output']>;
  /** Who it was sent to. */
  recipient: Scalars['String']['output'];
  sentAt: Maybe<Scalars['DateTime']['output']>;
  status: EmailDeliveryStatus;
  subject: Scalars['String']['output'];
};

/** A page of sent emails. */
export type EmailDeliveryList = {
  __typename?: 'EmailDeliveryList';
  items: Array<EmailDelivery>;
  totalItems: Scalars['Int']['output'];
};

/** Which sent emails to list. */
export type EmailDeliveryListOptions = {
  /** Only emails to this address. */
  recipient?: InputMaybe<Scalars['String']['input']>;
  /** Leave out the first this many. */
  skip?: InputMaybe<Scalars['Int']['input']>;
  /** Only emails with this status. */
  status?: InputMaybe<EmailDeliveryStatus>;
  /** At most this many; 20 when not given, 100 at most. */
  take?: InputMaybe<Scalars['Int']['input']>;
};

/** What happened to an email. */
export type EmailDeliveryStatus =
  /** Couldn't be delivered: no such address, or refused. */
  | 'BOUNCED'
  /** The recipient reported it as spam. */
  | 'COMPLAINED'
  /** Accepted by the recipient's server but not delivered yet; it's retried. */
  | 'DEFERRED'
  | 'DELIVERED'
  | 'FAILED'
  | 'QUEUED'
  | 'SENT'
  /** Not sent: the address unsubscribed, bounced before or complained. */
  | 'SUPPRESSED';

/** A record to add to a domain's DNS. */
export type EmailDnsRecord = {
  __typename?: 'EmailDnsRecord';
  /** The record's full host name. */
  host: Scalars['String']['output'];
  /** TXT, CNAME or MX. */
  type: Scalars['String']['output'];
  /** Whether the record is found with the right value. */
  valid: Scalars['Boolean']['output'];
  value: Scalars['String']['output'];
};

/** A domain the store sends email from. */
export type EmailDomain = {
  __typename?: 'EmailDomain';
  id: Scalars['String']['output'];
  /** PLATFORM: one EndofSzn made for the store. CUSTOM: the store's own. */
  kind: Scalars['String']['output'];
  lastCheckedAt: Maybe<Scalars['DateTime']['output']>;
  /** The sending domain, such as mail.yourbrand.com. */
  name: Scalars['String']['output'];
  /** What to add to DNS (custom domains); platform domains are set up automatically. */
  records: Array<EmailDnsRecord>;
  status: EmailDomainStatus;
  verifiedAt: Maybe<Scalars['DateTime']['output']>;
};

/** Whether a sending domain can send. */
export type EmailDomainStatus =
  /** Its records were removed or changed; sending fell back to the store's platform domain. */
  | 'FAILED'
  /** Waiting for its DNS records. */
  | 'PENDING'
  | 'VERIFIED';

/** The name and addresses the store's emails are sent with. */
export type EmailSender = {
  __typename?: 'EmailSender';
  /** The address emails come from. */
  fromAddress: Scalars['String']['output'];
  /** Shown as the sender, such as Fahmee Bakery. */
  fromName: Scalars['String']['output'];
  /** Where replies go: the store's own mailbox. */
  replyTo: Maybe<Scalars['String']['output']>;
};

/** Changes to the store's sender. */
export type EmailSenderInput = {
  /** Shown as the sender, such as Fahmee Bakery. */
  fromName: Scalars['String']['input'];
  /** Where replies go; a real mailbox the store reads. */
  replyTo?: InputMaybe<Scalars['String']['input']>;
};

/** The store's email sending setup. */
export type EmailSending = {
  __typename?: 'EmailSending';
  domains: Array<EmailDomain>;
  limits: EmailSendingLimits;
  sender: EmailSender;
};

/** How much the store may send in campaigns, and whether campaigns are paused. */
export type EmailSendingLimits = {
  __typename?: 'EmailSendingLimits';
  /** Whether campaigns are paused; store emails such as order confirmations are never paused. */
  campaignsPaused: Scalars['Boolean']['output'];
  /** Campaign emails the store may send a day. */
  dailyCampaignCap: Scalars['Int']['output'];
  /** Why campaigns are paused, and what to fix. */
  pausedReason: Maybe<Scalars['String']['output']>;
  /** Grows as the store sends without complaints or bounces. */
  warmupStage: Scalars['Int']['output'];
};

export type Mutation = {
  __typename?: 'Mutation';
  /** Removes notifications from the signed-in person's inbox. Returns how many were removed. */
  archiveNotifications: Scalars['Int']['output'];
  /** Adds a store alert. */
  createAlertRule: AlertRule;
  /** Deletes a store alert you created; built-in rules can't be deleted. */
  deleteAlertRule: Scalars['Boolean']['output'];
  /** Marks the signed-in person's notifications read: the ones given, or all when all is true. Returns how many changed. */
  markNotificationsRead: Scalars['Int']['output'];
  /** Changes how the signed-in person hears about one kind of event. */
  setNotificationPreference: NotificationPreference;
  /** Sets or removes the signed-in person's quiet hours. */
  setQuietHours: NotificationSettings;
  /** Changes a store alert. For a built-in rule, only recipients, channels, frequency and enabled change, and enabled only where it can be switched off. */
  updateAlertRule: AlertRule;
  /** Changes the store's sender name and reply-to address. */
  updateEmailSender: EmailSender;
  /** Changes settings for every store. Platform admins only. */
  updatePlatformMessagingSettings: PlatformMessagingSettings;
};


/** Removes notifications from the signed-in person's inbox. Returns how many were removed. */
export type MutationArchiveNotificationsArgs = {
  ids: Array<Scalars['String']['input']>;
};


/** Adds a store alert. */
export type MutationCreateAlertRuleArgs = {
  input: AlertRuleInput;
};


/** Deletes a store alert you created; built-in rules can't be deleted. */
export type MutationDeleteAlertRuleArgs = {
  id: Scalars['String']['input'];
};


/** Marks the signed-in person's notifications read: the ones given, or all when all is true. Returns how many changed. */
export type MutationMarkNotificationsReadArgs = {
  all?: InputMaybe<Scalars['Boolean']['input']>;
  ids?: InputMaybe<Array<Scalars['String']['input']>>;
};


/** Changes how the signed-in person hears about one kind of event. */
export type MutationSetNotificationPreferenceArgs = {
  input: NotificationPreferenceInput;
};


/** Sets or removes the signed-in person's quiet hours. */
export type MutationSetQuietHoursArgs = {
  input?: InputMaybe<QuietHoursInput>;
};


/** Changes a store alert. For a built-in rule, only recipients, channels, frequency and enabled change, and enabled only where it can be switched off. */
export type MutationUpdateAlertRuleArgs = {
  id: Scalars['String']['input'];
  input: AlertRuleInput;
};


/** Changes the store's sender name and reply-to address. */
export type MutationUpdateEmailSenderArgs = {
  input: EmailSenderInput;
};


/** Changes settings for every store. Platform admins only. */
export type MutationUpdatePlatformMessagingSettingsArgs = {
  input: PlatformMessagingSettingsInput;
};

/** Something that happened in the store, in a person's notification inbox. */
export type Notification = {
  __typename?: 'Notification';
  /** More detail, or empty. */
  body: Scalars['String']['output'];
  createdAt: Scalars['DateTime']['output'];
  /** The kind of event, such as order.paid or assistant.waiting. */
  eventType: Scalars['String']['output'];
  id: Scalars['String']['output'];
  /** Where to go to act on it, a dashboard path or a full address; empty when there's nowhere to go. */
  link: Maybe<Scalars['String']['output']>;
  /** When the person read it; empty while unread. */
  readAt: Maybe<Scalars['DateTime']['output']>;
  /** One line saying what happened. */
  title: Scalars['String']['output'];
};

/** A way to be notified. */
export type NotificationChannel =
  | 'EMAIL'
  /** The bell in the dashboard. */
  | 'IN_APP';

/** A kind of event people can be notified about. */
export type NotificationEventType = {
  __typename?: 'NotificationEventType';
  description: Scalars['String']['output'];
  /** What happened, in plain words. */
  label: Scalars['String']['output'];
  /** The event's name, such as order.paid. */
  type: Scalars['String']['output'];
};

/** How often a notification channel delivers: at once, or grouped into a digest. */
export type NotificationFrequency =
  | 'DAILY'
  | 'HOURLY'
  | 'INSTANT';

/** A page of notifications. */
export type NotificationList = {
  __typename?: 'NotificationList';
  items: Array<Notification>;
  /** How many notifications match, across all pages. */
  totalItems: Scalars['Int']['output'];
};

/** Which notifications to list. */
export type NotificationListOptions = {
  /** Leave out the first this many. */
  skip?: InputMaybe<Scalars['Int']['input']>;
  /** At most this many; 20 when not given, 100 at most. */
  take?: InputMaybe<Scalars['Int']['input']>;
  /** Only notifications not read yet. */
  unreadOnly?: InputMaybe<Scalars['Boolean']['input']>;
};

/** How the signed-in person wants to hear about one kind of event. It decides how the built-in alerts reach them; for store alerts someone set up it can only switch a channel off for them, never add one. */
export type NotificationPreference = {
  __typename?: 'NotificationPreference';
  /** Whether they get an email. */
  email: Scalars['Boolean']['output'];
  eventType: Scalars['String']['output'];
  /** For email: at once, or in an hourly or daily digest. */
  frequency: NotificationFrequency;
  /** Whether it appears in their dashboard inbox. */
  inApp: Scalars['Boolean']['output'];
};

/** A change to how the signed-in person hears about one kind of event. */
export type NotificationPreferenceInput = {
  /** Send an email. */
  email: Scalars['Boolean']['input'];
  /** The event's name, from notificationEventTypes. */
  eventType: Scalars['String']['input'];
  /** For email: INSTANT, HOURLY or DAILY. */
  frequency: NotificationFrequency;
  /** Show it in the dashboard inbox. */
  inApp: Scalars['Boolean']['input'];
};

/** The signed-in person's notification settings in this store. */
export type NotificationSettings = {
  __typename?: 'NotificationSettings';
  /** One entry for every kind of event they can be notified about. */
  preferences: Array<NotificationPreference>;
  /** Empty when they have no quiet hours. */
  quietHours: Maybe<QuietHours>;
};

/** Settings for every store, kept by platform admins. */
export type PlatformMessagingSettings = {
  __typename?: 'PlatformMessagingSettings';
  /** EndofSzn's postal address, in the footer of platform emails. */
  businessAddress: Maybe<Scalars['String']['output']>;
};

/** Changes to the platform's messaging settings. */
export type PlatformMessagingSettingsInput = {
  /** EndofSzn's postal address, one line, as it should appear in email footers. */
  businessAddress?: InputMaybe<Scalars['String']['input']>;
};

export type Query = {
  __typename?: 'Query';
  /** The store's alert rules, built-in ones first. */
  alertRules: Array<AlertRule>;
  /** Emails the store sent, newest first, with what happened to each. */
  emailDeliveries: EmailDeliveryList;
  /** The store's email sender, sending domains and limits. */
  emailSending: EmailSending;
  /** The kinds of events people can be notified about. */
  notificationEventTypes: Array<NotificationEventType>;
  /** The signed-in person's notification settings in this store. */
  notificationSettings: NotificationSettings;
  /** The signed-in person's notifications in this store, newest first. */
  notifications: NotificationList;
  /** Settings for every store. Platform admins only. */
  platformMessagingSettings: PlatformMessagingSettings;
  /** How many of the signed-in person's notifications are unread. */
  unreadNotificationCount: Scalars['Int']['output'];
};


/** Emails the store sent, newest first, with what happened to each. */
export type QueryEmailDeliveriesArgs = {
  options?: InputMaybe<EmailDeliveryListOptions>;
};


/** The signed-in person's notifications in this store, newest first. */
export type QueryNotificationsArgs = {
  options?: InputMaybe<NotificationListOptions>;
};

/** Hours when the signed-in person gets no notification emails; they wait until the quiet hours end. */
export type QuietHours = {
  __typename?: 'QuietHours';
  /** End time, 24-hour HH:MM. */
  end: Scalars['String']['output'];
  /** Start time, 24-hour HH:MM. */
  start: Scalars['String']['output'];
  /** The IANA time zone the times are in, such as America/Toronto. */
  timeZone: Scalars['String']['output'];
};

/** Quiet hours for the signed-in person; send null to remove them. */
export type QuietHoursInput = {
  /** End time, 24-hour HH:MM. */
  end: Scalars['String']['input'];
  /** Start time, 24-hour HH:MM. */
  start: Scalars['String']['input'];
  /** An IANA time zone, such as America/Toronto. */
  timeZone: Scalars['String']['input'];
};

/** A role in the store's team. */
export type StoreTeamRole =
  | 'OWNER'
  | 'STAFF';



export type ResolverTypeWrapper<T> = Promise<T> | T;


export type ResolverWithResolve<TResult, TParent, TContext, TArgs> = {
  resolve: ResolverFn<TResult, TParent, TContext, TArgs>;
};
export type Resolver<TResult, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>, TArgs = Record<PropertyKey, never>> = ResolverFn<TResult, TParent, TContext, TArgs> | ResolverWithResolve<TResult, TParent, TContext, TArgs>;

export type ResolverFn<TResult, TParent, TContext, TArgs> = (
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => Promise<TResult> | TResult;

export type SubscriptionSubscribeFn<TResult, TParent, TContext, TArgs> = (
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => AsyncIterable<TResult> | Promise<AsyncIterable<TResult>>;

export type SubscriptionResolveFn<TResult, TParent, TContext, TArgs> = (
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => TResult | Promise<TResult>;

export interface SubscriptionSubscriberObject<TResult, TKey extends string, TParent, TContext, TArgs> {
  subscribe: SubscriptionSubscribeFn<{ [key in TKey]: TResult }, TParent, TContext, TArgs>;
  resolve?: SubscriptionResolveFn<TResult, { [key in TKey]: TResult }, TContext, TArgs>;
}

export interface SubscriptionResolverObject<TResult, TParent, TContext, TArgs> {
  subscribe: SubscriptionSubscribeFn<any, TParent, TContext, TArgs>;
  resolve: SubscriptionResolveFn<TResult, any, TContext, TArgs>;
}

export type SubscriptionObject<TResult, TKey extends string, TParent, TContext, TArgs> =
  | SubscriptionSubscriberObject<TResult, TKey, TParent, TContext, TArgs>
  | SubscriptionResolverObject<TResult, TParent, TContext, TArgs>;

export type SubscriptionResolver<TResult, TKey extends string, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>, TArgs = Record<PropertyKey, never>> =
  | ((...args: any[]) => SubscriptionObject<TResult, TKey, TParent, TContext, TArgs>)
  | SubscriptionObject<TResult, TKey, TParent, TContext, TArgs>;

export type TypeResolveFn<TTypes, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>> = (
  parent: TParent,
  context: TContext,
  info: GraphQLResolveInfo
) => Maybe<TTypes> | Promise<Maybe<TTypes>>;

export type IsTypeOfResolverFn<T = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>> = (obj: T, context: TContext, info: GraphQLResolveInfo) => boolean | Promise<boolean>;

export type NextResolverFn<T> = () => Promise<T>;

export type DirectiveResolverFn<TResult = Record<PropertyKey, never>, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>, TArgs = Record<PropertyKey, never>> = (
  next: NextResolverFn<TResult>,
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => TResult | Promise<TResult>;





/** Mapping between all available schema types and the resolvers types */
export type ResolversTypes = {
  AlertRecipients: ResolverTypeWrapper<AlertRecipients>;
  AlertRecipientsInput: AlertRecipientsInput;
  AlertRule: ResolverTypeWrapper<AlertRule>;
  AlertRuleInput: AlertRuleInput;
  Boolean: ResolverTypeWrapper<Scalars['Boolean']['output']>;
  DateTime: ResolverTypeWrapper<Scalars['DateTime']['output']>;
  EmailDelivery: ResolverTypeWrapper<EmailDelivery>;
  EmailDeliveryList: ResolverTypeWrapper<EmailDeliveryList>;
  EmailDeliveryListOptions: EmailDeliveryListOptions;
  EmailDeliveryStatus: EmailDeliveryStatus;
  EmailDnsRecord: ResolverTypeWrapper<EmailDnsRecord>;
  EmailDomain: ResolverTypeWrapper<EmailDomain>;
  EmailDomainStatus: EmailDomainStatus;
  EmailSender: ResolverTypeWrapper<EmailSender>;
  EmailSenderInput: EmailSenderInput;
  EmailSending: ResolverTypeWrapper<EmailSending>;
  EmailSendingLimits: ResolverTypeWrapper<EmailSendingLimits>;
  Int: ResolverTypeWrapper<Scalars['Int']['output']>;
  JSON: ResolverTypeWrapper<Scalars['JSON']['output']>;
  Mutation: ResolverTypeWrapper<Record<PropertyKey, never>>;
  Notification: ResolverTypeWrapper<Notification>;
  NotificationChannel: NotificationChannel;
  NotificationEventType: ResolverTypeWrapper<NotificationEventType>;
  NotificationFrequency: NotificationFrequency;
  NotificationList: ResolverTypeWrapper<NotificationList>;
  NotificationListOptions: NotificationListOptions;
  NotificationPreference: ResolverTypeWrapper<NotificationPreference>;
  NotificationPreferenceInput: NotificationPreferenceInput;
  NotificationSettings: ResolverTypeWrapper<NotificationSettings>;
  PlatformMessagingSettings: ResolverTypeWrapper<PlatformMessagingSettings>;
  PlatformMessagingSettingsInput: PlatformMessagingSettingsInput;
  Query: ResolverTypeWrapper<Record<PropertyKey, never>>;
  QuietHours: ResolverTypeWrapper<QuietHours>;
  QuietHoursInput: QuietHoursInput;
  StoreTeamRole: StoreTeamRole;
  String: ResolverTypeWrapper<Scalars['String']['output']>;
};

/** Mapping between all available schema types and the resolvers parents */
export type ResolversParentTypes = {
  AlertRecipients: AlertRecipients;
  AlertRecipientsInput: AlertRecipientsInput;
  AlertRule: AlertRule;
  AlertRuleInput: AlertRuleInput;
  Boolean: Scalars['Boolean']['output'];
  DateTime: Scalars['DateTime']['output'];
  EmailDelivery: EmailDelivery;
  EmailDeliveryList: EmailDeliveryList;
  EmailDeliveryListOptions: EmailDeliveryListOptions;
  EmailDnsRecord: EmailDnsRecord;
  EmailDomain: EmailDomain;
  EmailSender: EmailSender;
  EmailSenderInput: EmailSenderInput;
  EmailSending: EmailSending;
  EmailSendingLimits: EmailSendingLimits;
  Int: Scalars['Int']['output'];
  JSON: Scalars['JSON']['output'];
  Mutation: Record<PropertyKey, never>;
  Notification: Notification;
  NotificationEventType: NotificationEventType;
  NotificationList: NotificationList;
  NotificationListOptions: NotificationListOptions;
  NotificationPreference: NotificationPreference;
  NotificationPreferenceInput: NotificationPreferenceInput;
  NotificationSettings: NotificationSettings;
  PlatformMessagingSettings: PlatformMessagingSettings;
  PlatformMessagingSettingsInput: PlatformMessagingSettingsInput;
  Query: Record<PropertyKey, never>;
  QuietHours: QuietHours;
  QuietHoursInput: QuietHoursInput;
  String: Scalars['String']['output'];
};

export type AlertRecipientsResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['AlertRecipients'] = ResolversParentTypes['AlertRecipients']> = {
  addresses?: Resolver<Array<ResolversTypes['String']>, ParentType, ContextType>;
  people?: Resolver<Array<ResolversTypes['String']>, ParentType, ContextType>;
  roles?: Resolver<Array<ResolversTypes['StoreTeamRole']>, ParentType, ContextType>;
};

export type AlertRuleResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['AlertRule'] = ResolversParentTypes['AlertRule']> = {
  builtIn?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  channels?: Resolver<Array<ResolversTypes['NotificationChannel']>, ParentType, ContextType>;
  enabled?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  eventType?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  frequency?: Resolver<ResolversTypes['NotificationFrequency'], ParentType, ContextType>;
  id?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  name?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  recipients?: Resolver<ResolversTypes['AlertRecipients'], ParentType, ContextType>;
};

export interface DateTimeScalarConfig extends GraphQLScalarTypeConfig<ResolversTypes['DateTime'], any> {
  name: 'DateTime';
}

export type EmailDeliveryResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['EmailDelivery'] = ResolversParentTypes['EmailDelivery']> = {
  clickedAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  createdAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  error?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  eventType?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  id?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  openedAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  recipient?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  sentAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  status?: Resolver<ResolversTypes['EmailDeliveryStatus'], ParentType, ContextType>;
  subject?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
};

export type EmailDeliveryListResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['EmailDeliveryList'] = ResolversParentTypes['EmailDeliveryList']> = {
  items?: Resolver<Array<ResolversTypes['EmailDelivery']>, ParentType, ContextType>;
  totalItems?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
};

export type EmailDnsRecordResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['EmailDnsRecord'] = ResolversParentTypes['EmailDnsRecord']> = {
  host?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  type?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  valid?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  value?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
};

export type EmailDomainResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['EmailDomain'] = ResolversParentTypes['EmailDomain']> = {
  id?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  kind?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  lastCheckedAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  name?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  records?: Resolver<Array<ResolversTypes['EmailDnsRecord']>, ParentType, ContextType>;
  status?: Resolver<ResolversTypes['EmailDomainStatus'], ParentType, ContextType>;
  verifiedAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
};

export type EmailSenderResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['EmailSender'] = ResolversParentTypes['EmailSender']> = {
  fromAddress?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  fromName?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  replyTo?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
};

export type EmailSendingResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['EmailSending'] = ResolversParentTypes['EmailSending']> = {
  domains?: Resolver<Array<ResolversTypes['EmailDomain']>, ParentType, ContextType>;
  limits?: Resolver<ResolversTypes['EmailSendingLimits'], ParentType, ContextType>;
  sender?: Resolver<ResolversTypes['EmailSender'], ParentType, ContextType>;
};

export type EmailSendingLimitsResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['EmailSendingLimits'] = ResolversParentTypes['EmailSendingLimits']> = {
  campaignsPaused?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  dailyCampaignCap?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
  pausedReason?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  warmupStage?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
};

export interface JsonScalarConfig extends GraphQLScalarTypeConfig<ResolversTypes['JSON'], any> {
  name: 'JSON';
}

export type MutationResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['Mutation'] = ResolversParentTypes['Mutation']> = {
  archiveNotifications?: Resolver<ResolversTypes['Int'], ParentType, ContextType, RequireFields<MutationArchiveNotificationsArgs, 'ids'>>;
  createAlertRule?: Resolver<ResolversTypes['AlertRule'], ParentType, ContextType, RequireFields<MutationCreateAlertRuleArgs, 'input'>>;
  deleteAlertRule?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType, RequireFields<MutationDeleteAlertRuleArgs, 'id'>>;
  markNotificationsRead?: Resolver<ResolversTypes['Int'], ParentType, ContextType, Partial<MutationMarkNotificationsReadArgs>>;
  setNotificationPreference?: Resolver<ResolversTypes['NotificationPreference'], ParentType, ContextType, RequireFields<MutationSetNotificationPreferenceArgs, 'input'>>;
  setQuietHours?: Resolver<ResolversTypes['NotificationSettings'], ParentType, ContextType, Partial<MutationSetQuietHoursArgs>>;
  updateAlertRule?: Resolver<ResolversTypes['AlertRule'], ParentType, ContextType, RequireFields<MutationUpdateAlertRuleArgs, 'id' | 'input'>>;
  updateEmailSender?: Resolver<ResolversTypes['EmailSender'], ParentType, ContextType, RequireFields<MutationUpdateEmailSenderArgs, 'input'>>;
  updatePlatformMessagingSettings?: Resolver<ResolversTypes['PlatformMessagingSettings'], ParentType, ContextType, RequireFields<MutationUpdatePlatformMessagingSettingsArgs, 'input'>>;
};

export type NotificationResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['Notification'] = ResolversParentTypes['Notification']> = {
  body?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  createdAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  eventType?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  id?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  link?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  readAt?: Resolver<Maybe<ResolversTypes['DateTime']>, ParentType, ContextType>;
  title?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
};

export type NotificationEventTypeResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['NotificationEventType'] = ResolversParentTypes['NotificationEventType']> = {
  description?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  label?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  type?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
};

export type NotificationListResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['NotificationList'] = ResolversParentTypes['NotificationList']> = {
  items?: Resolver<Array<ResolversTypes['Notification']>, ParentType, ContextType>;
  totalItems?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
};

export type NotificationPreferenceResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['NotificationPreference'] = ResolversParentTypes['NotificationPreference']> = {
  email?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
  eventType?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  frequency?: Resolver<ResolversTypes['NotificationFrequency'], ParentType, ContextType>;
  inApp?: Resolver<ResolversTypes['Boolean'], ParentType, ContextType>;
};

export type NotificationSettingsResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['NotificationSettings'] = ResolversParentTypes['NotificationSettings']> = {
  preferences?: Resolver<Array<ResolversTypes['NotificationPreference']>, ParentType, ContextType>;
  quietHours?: Resolver<Maybe<ResolversTypes['QuietHours']>, ParentType, ContextType>;
};

export type PlatformMessagingSettingsResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['PlatformMessagingSettings'] = ResolversParentTypes['PlatformMessagingSettings']> = {
  businessAddress?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
};

export type QueryResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['Query'] = ResolversParentTypes['Query']> = {
  alertRules?: Resolver<Array<ResolversTypes['AlertRule']>, ParentType, ContextType>;
  emailDeliveries?: Resolver<ResolversTypes['EmailDeliveryList'], ParentType, ContextType, Partial<QueryEmailDeliveriesArgs>>;
  emailSending?: Resolver<ResolversTypes['EmailSending'], ParentType, ContextType>;
  notificationEventTypes?: Resolver<Array<ResolversTypes['NotificationEventType']>, ParentType, ContextType>;
  notificationSettings?: Resolver<ResolversTypes['NotificationSettings'], ParentType, ContextType>;
  notifications?: Resolver<ResolversTypes['NotificationList'], ParentType, ContextType, Partial<QueryNotificationsArgs>>;
  platformMessagingSettings?: Resolver<ResolversTypes['PlatformMessagingSettings'], ParentType, ContextType>;
  unreadNotificationCount?: Resolver<ResolversTypes['Int'], ParentType, ContextType>;
};

export type QuietHoursResolvers<ContextType = { store: string; person: { userId: string } }, ParentType extends ResolversParentTypes['QuietHours'] = ResolversParentTypes['QuietHours']> = {
  end?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  start?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  timeZone?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
};

export type Resolvers<ContextType = { store: string; person: { userId: string } }> = {
  AlertRecipients?: AlertRecipientsResolvers<ContextType>;
  AlertRule?: AlertRuleResolvers<ContextType>;
  DateTime?: GraphQLScalarType;
  EmailDelivery?: EmailDeliveryResolvers<ContextType>;
  EmailDeliveryList?: EmailDeliveryListResolvers<ContextType>;
  EmailDnsRecord?: EmailDnsRecordResolvers<ContextType>;
  EmailDomain?: EmailDomainResolvers<ContextType>;
  EmailSender?: EmailSenderResolvers<ContextType>;
  EmailSending?: EmailSendingResolvers<ContextType>;
  EmailSendingLimits?: EmailSendingLimitsResolvers<ContextType>;
  JSON?: GraphQLScalarType;
  Mutation?: MutationResolvers<ContextType>;
  Notification?: NotificationResolvers<ContextType>;
  NotificationEventType?: NotificationEventTypeResolvers<ContextType>;
  NotificationList?: NotificationListResolvers<ContextType>;
  NotificationPreference?: NotificationPreferenceResolvers<ContextType>;
  NotificationSettings?: NotificationSettingsResolvers<ContextType>;
  PlatformMessagingSettings?: PlatformMessagingSettingsResolvers<ContextType>;
  Query?: QueryResolvers<ContextType>;
  QuietHours?: QuietHoursResolvers<ContextType>;
};

