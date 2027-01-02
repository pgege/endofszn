import { z } from 'zod';

/**
 * Everything that can happen and lead to a message. Producers (commerce's outbox, the api, the workspace service, the
 * Cognito Lambda, messaging itself) send one of these to messaging's `/internal/events`; the payload is checked
 * against its schema before anything is stored.
 */

const money = z.object({ amount: z.number().int(), currency: z.string().length(3) });

const person = z.object({
  userId: z.string().min(1),
  email: z.email(),
  name: z.string().min(1),
});

const storeProfile = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  /** The storefront address label (`<address>.endofszn.com`); the store's platform sending domain follows it. */
  address: z.string().min(1),
  supportEmail: z.email().nullable(),
  storefrontUrl: z.url(),
});

const dashboardPath = z.string().regex(/^\/dashboard\//, 'A dashboard path such as /dashboard/?chat=…');

export const orderLine = z.object({
  name: z.string(),
  variant: z.string().nullable(),
  quantity: z.number().int().positive(),
  total: money,
  image: z.url().nullable(),
});

/** One shipment of an order: what the store sent, with whom, and how the shopper follows it. */
export const shipment = z.object({
  id: z.string(),
  /** The carrier's name, or null when the store chose "Other carrier". */
  carrier: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  /** Only http(s): it becomes the email's "Track your parcel" button. */
  trackingUrl: z.url({ protocol: /^https?$/ }).nullable(),
  /** When it was marked shipped, or delivered for `order.delivered`. */
  at: z.iso.datetime(),
  lines: z.array(orderLine.omit({ total: true })).min(1),
  /** Whether everything in the order has now shipped (or been delivered, for `order.delivered`). */
  complete: z.boolean(),
});

const shipmentEvent = z.object({
  order: z.object({ id: z.string(), code: z.string(), statusUrl: z.url(), shippingAddress: z.array(z.string()).nullable() }),
  shipment,
  customer: z.object({ email: z.email(), firstName: z.string().nullable() }),
});

export const EVENT_PAYLOADS = {
  'order.paid': z.object({
    order: z.object({
      id: z.string(),
      code: z.string(),
      placedAt: z.iso.datetime(),
      lines: z.array(orderLine).min(1),
      discounts: z.array(z.object({ description: z.string(), amount: money })).default([]),
      subtotal: money,
      shipping: money,
      tax: money,
      total: money,
      statusUrl: z.url(),
      shippingAddress: z.array(z.string()).nullable(),
    }),
    customer: z.object({ email: z.email(), firstName: z.string().nullable() }),
  }),
  /** The store marked a shipment of the order shipped (from the order page, or the assistant with approval). */
  'order.shipped': shipmentEvent,
  /** The store marked a shipment of the order delivered. */
  'order.delivered': shipmentEvent,
  /**
   * A card payment was charged but couldn't be added to its order (the order was cancelled, already paid, or changed).
   * Nothing is refunded automatically: the store's team fulfils the order or refunds the payment from the order page.
   */
  'payment.attention': z.object({
    order: z.object({ id: z.string(), code: z.string() }),
    paymentId: z.string(),
    amount: money,
    reason: z.string(),
  }),
  'team.invitation': z.object({
    email: z.email(),
    storeName: z.string(),
    inviterName: z.string(),
    link: z.url(),
  }),
  /**
   * A sign-in, sign-up or reset code, merchants' and shoppers' alike. Always a platform event (the envelope's store is
   * null) sent from EndofSzn: a shopper account is one EndofSzn account that works at every store, so no store's team
   * ever sees a code in its sent emails.
   */
  'auth.code': z.object({
    pool: z.enum(['merchant', 'shopper']),
    trigger: z.enum(['sign-up', 'sign-in', 'forgot-password', 'verify-email', 'admin-created']),
    email: z.email(),
    name: z.string().nullable(),
    code: z.string().min(1).max(64),
  }),
  'store.created': z.object({ store: storeProfile, owner: person }),
  'store.updated': z.object({ store: storeProfile }),
  /** `link` is the dashboard path that opens the chat (`/dashboard/?chat=<id>`). */
  'assistant.waiting': z.object({ person, chat: z.string(), question: z.string(), link: dashboardPath }),
  'assistant.finished': z.object({ person, chat: z.string(), summary: z.string(), link: dashboardPath }),
} as const;

export type EventType = keyof typeof EVENT_PAYLOADS;
export type EventPayload<T extends EventType> = z.infer<(typeof EVENT_PAYLOADS)[T]>;

export const EVENT_TYPES = Object.keys(EVENT_PAYLOADS) as EventType[];

/** The envelope every producer sends. `id` makes delivery idempotent: messaging ignores an id it has already stored. */
export const eventEnvelope = z.object({
  id: z.string().min(1).max(200),
  type: z.enum(EVENT_TYPES as [EventType, ...EventType[]]),
  /** The store's channel code, or null for platform events (merchant sign-in codes). */
  store: z.string().min(1).nullable(),
  occurredAt: z.iso.datetime(),
  /** Who caused it, for the activity log and "you did this" filtering. */
  actor: z.object({ kind: z.enum(['person', 'assistant', 'shopper', 'system']), userId: z.string().nullable(), name: z.string().nullable() }),
  subject: z.object({ kind: z.string(), id: z.string() }).nullable(),
  payload: z.unknown(),
});

export type EventEnvelope = z.infer<typeof eventEnvelope>;

export interface CheckedEvent<T extends EventType = EventType> extends Omit<EventEnvelope, 'payload' | 'type'> {
  type: T;
  payload: EventPayload<T>;
}

/** Parses an envelope and its payload; throws a ZodError naming what's wrong. */
/** Events that belong to the platform, never to a store: their envelope's store must be null. */
export const PLATFORM_EVENTS: EventType[] = ['auth.code'];

export function checkEvent(input: unknown): CheckedEvent {
  const envelope = eventEnvelope.parse(input);
  if (PLATFORM_EVENTS.includes(envelope.type) && envelope.store !== null) {
    throw new z.ZodError([{ code: 'custom', path: ['store'], message: `${envelope.type} events belong to the platform; send store: null`, input: envelope.store }]);
  }
  const payload = EVENT_PAYLOADS[envelope.type].parse(envelope.payload);
  return { ...envelope, payload } as CheckedEvent;
}
