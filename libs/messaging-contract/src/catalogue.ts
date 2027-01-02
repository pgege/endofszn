import type { EventPayload, EventType } from './events';

export type Channel = 'in_app' | 'email';
export type Frequency = 'instant' | 'hourly' | 'daily';
export type StoreRole = 'owner' | 'staff';

/** Who a rule sends to. `contact` and `subjectPerson` take the address from the event itself. */
export type Recipients =
  | { kind: 'team'; roles: StoreRole[]; people: string[]; addresses: string[] }
  | { kind: 'contact' }
  | { kind: 'subjectPerson' };

/**
 * A rule every store (or the platform) has without anyone creating it: the store's own emails and the alerts people
 * expect from day one. People can edit them, and switch them off where `canDisable`; nobody can delete them.
 */
export interface BuiltInRule {
  key: string;
  name: string;
  scope: 'store' | 'platform';
  recipients: Recipients;
  channels: Channel[];
  frequency: Frequency;
  template: string;
  /** Sent from the store's own sender, or from EndofSzn's. */
  sender: 'store' | 'platform';
  canDisable: boolean;
  enabled: boolean;
}

export interface Summary {
  title: string;
  body: string;
  link: string | null;
}

export interface EventDefinition<T extends EventType> {
  label: string;
  description: string;
  /** Whether people can write their own alert rules on this event, and get it in their inbox. */
  alertable: boolean;
  /** One line for the inbox, alert emails and digests. Never includes another person's private data beyond a name. */
  summary: (payload: EventPayload<T>) => Summary;
  builtIn: BuiltInRule[];
  /** The merge tags a template for this event may use, beyond `store.*` and `recipient.*`. */
  mergeTags: string[];
}

const format = (money: { amount: number; currency: string }) =>
  new Intl.NumberFormat('en', { style: 'currency', currency: money.currency }).format(money.amount / 100);

const shipmentLine = (shipment: EventPayload<'order.shipped'>['shipment']) => {
  const items = shipment.lines.reduce((sum, line) => sum + line.quantity, 0);
  return [`${items} ${items === 1 ? 'item' : 'items'}`, shipment.carrier, shipment.trackingNumber].filter(Boolean).join(' · ');
};

export const CATALOGUE: { [T in EventType]: EventDefinition<T> } = {
  'order.paid': {
    label: 'An order is paid',
    description: 'A shopper paid for an order on the storefront.',
    alertable: true,
    summary: ({ order }) => ({
      title: `Order ${order.code} paid`,
      body: `${order.lines.reduce((sum, line) => sum + line.quantity, 0)} items, ${format(order.total)}`,
      link: `/dashboard/orders/${order.id}`,
    }),
    builtIn: [
      {
        key: 'order-confirmation',
        name: 'Order confirmation to the shopper',
        scope: 'store',
        recipients: { kind: 'contact' },
        channels: ['email'],
        frequency: 'instant',
        template: 'order-confirmation',
        sender: 'store',
        canDisable: true,
        enabled: true,
      },
      {
        key: 'new-order',
        name: 'New orders to owners',
        scope: 'store',
        recipients: { kind: 'team', roles: ['owner'], people: [], addresses: [] },
        channels: ['in_app'],
        frequency: 'instant',
        template: 'alert',
        sender: 'platform',
        canDisable: true,
        enabled: true,
      },
    ],
    mergeTags: ['order.code', 'order.total', 'order.statusUrl', 'customer.firstName'],
  },
  'order.shipped': {
    label: 'An order ships',
    description: 'A shipment of an order was marked shipped, with its carrier and tracking number.',
    alertable: true,
    summary: ({ order, shipment }) => ({
      title: `Order ${order.code} ${shipment.complete ? 'shipped' : 'partly shipped'}`,
      body: shipmentLine(shipment),
      link: `/dashboard/orders/${order.id}`,
    }),
    builtIn: [
      {
        key: 'order-shipped',
        name: 'Shipped email to the shopper',
        scope: 'store',
        recipients: { kind: 'contact' },
        channels: ['email'],
        frequency: 'instant',
        template: 'order-shipped',
        sender: 'store',
        canDisable: true,
        enabled: true,
      },
    ],
    mergeTags: ['order.code', 'order.statusUrl', 'shipment.carrier', 'shipment.trackingNumber', 'shipment.trackingUrl', 'customer.firstName'],
  },
  'order.delivered': {
    label: 'An order is delivered',
    description: 'A shipment of an order was marked delivered.',
    alertable: true,
    summary: ({ order, shipment }) => ({
      title: `Order ${order.code} ${shipment.complete ? 'delivered' : 'partly delivered'}`,
      body: shipmentLine(shipment),
      link: `/dashboard/orders/${order.id}`,
    }),
    builtIn: [
      {
        key: 'order-delivered',
        name: 'Delivered email to the shopper',
        scope: 'store',
        recipients: { kind: 'contact' },
        channels: ['email'],
        frequency: 'instant',
        template: 'order-delivered',
        sender: 'store',
        canDisable: true,
        enabled: true,
      },
    ],
    mergeTags: ['order.code', 'order.statusUrl', 'shipment.carrier', 'shipment.trackingNumber', 'shipment.trackingUrl', 'customer.firstName'],
  },
  'payment.attention': {
    label: 'A card payment needs you',
    description: "A card payment was charged but couldn't be added to its order. Nothing was refunded: fulfil the order or refund the payment from the order page.",
    alertable: true,
    summary: ({ order, amount, reason }) => ({
      title: `A card payment for order ${order.code} needs you`,
      body: `${format(amount)} was charged but couldn't be added to the order, because ${reason}. Fulfil the order or refund the payment from the order page.`,
      link: `/dashboard/orders/${order.id}`,
    }),
    builtIn: [
      {
        key: 'payment-attention',
        name: 'Card payments that need you, to owners',
        scope: 'store',
        recipients: { kind: 'team', roles: ['owner'], people: [], addresses: [] },
        channels: ['in_app', 'email'],
        frequency: 'instant',
        template: 'alert',
        sender: 'platform',
        // Money the store holds for an order it hasn't placed: someone must always hear about it.
        canDisable: false,
        enabled: true,
      },
    ],
    mergeTags: ['order.code'],
  },
  'team.invitation': {
    label: 'Someone is invited to the team',
    description: 'A team member invited someone to help run the store.',
    alertable: false,
    summary: ({ email, inviterName }) => ({ title: `${inviterName} invited ${email}`, body: 'They can join from the email we sent.', link: '/dashboard/team' }),
    builtIn: [
      {
        key: 'team-invitation',
        name: 'Invitation email',
        scope: 'store',
        recipients: { kind: 'contact' },
        channels: ['email'],
        frequency: 'instant',
        template: 'team-invitation',
        sender: 'platform',
        canDisable: false,
        enabled: true,
      },
    ],
    mergeTags: ['storeName', 'inviterName', 'link'],
  },
  'auth.code': {
    label: 'A sign-in code is requested',
    description: 'Someone asked for a code to sign in, sign up or reset their password.',
    alertable: false,
    summary: () => ({ title: 'Sign-in code sent', body: '', link: null }),
    builtIn: [
      {
        // Merchants' and shoppers' codes alike: platform email from EndofSzn.
        key: 'auth-code',
        name: 'Sign-in codes',
        scope: 'platform',
        recipients: { kind: 'contact' },
        channels: ['email'],
        frequency: 'instant',
        template: 'auth-code',
        sender: 'platform',
        canDisable: false,
        enabled: true,
      },
    ],
    mergeTags: ['code', 'trigger'],
  },
  'store.created': {
    label: 'A store is created',
    description: 'A new store was set up.',
    alertable: false,
    summary: ({ store }) => ({ title: `${store.name} was created`, body: '', link: null }),
    builtIn: [],
    mergeTags: [],
  },
  'store.updated': {
    label: "The store's details change",
    description: "The store's name, address or support email changed.",
    alertable: false,
    summary: ({ store }) => ({ title: `${store.name}'s details changed`, body: '', link: '/dashboard/store' }),
    builtIn: [],
    mergeTags: [],
  },
  'assistant.waiting': {
    label: 'The assistant is waiting for you',
    description: 'The assistant asked you something or needs your approval before it can go on.',
    alertable: true,
    summary: ({ chat, question, link }) => ({ title: `The assistant is waiting: ${chat}`, body: question, link }),
    builtIn: [
      {
        key: 'assistant-waiting',
        name: 'The assistant is waiting for you',
        scope: 'store',
        recipients: { kind: 'subjectPerson' },
        // In the bell by default; people who want an email too turn it on in Settings > Notifications.
        channels: ['in_app'],
        frequency: 'instant',
        template: 'alert',
        sender: 'platform',
        canDisable: true,
        enabled: true,
      },
    ],
    mergeTags: [],
  },
  'assistant.finished': {
    label: 'The assistant finished',
    description: 'The assistant finished a long task you asked for (one that took over two minutes).',
    alertable: true,
    summary: ({ chat, summary, link }) => ({ title: `The assistant finished: ${chat}`, body: summary, link }),
    builtIn: [
      {
        key: 'assistant-finished',
        name: 'The assistant finished',
        scope: 'store',
        recipients: { kind: 'subjectPerson' },
        channels: ['in_app'],
        frequency: 'instant',
        template: 'alert',
        sender: 'platform',
        canDisable: true,
        enabled: true,
      },
    ],
    mergeTags: [],
  },
};

export function definitionOf<T extends EventType>(type: T): EventDefinition<T> {
  return CATALOGUE[type];
}
