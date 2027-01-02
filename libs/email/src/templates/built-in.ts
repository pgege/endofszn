import type { BlockType, EmailTemplate } from '../document';
import { emailTemplate } from '../document';

/** A template EndofSzn provides: what it says, what it may show, and why the recipient gets it (the footer line). */
export interface BuiltInTemplate {
  key: string;
  name: string;
  template: EmailTemplate;
  /** Merge tag paths the template (and edits of it) may use. */
  allowedTags: string[];
  allowedDataBlocks: BlockType[];
  reason: string;
}

const p = (text: string) => ({ kind: 'paragraph' as const, spans: [{ text }] });

function define(input: Omit<BuiltInTemplate, 'template'> & { template: unknown }): BuiltInTemplate {
  return { ...input, template: emailTemplate.parse(input.template) };
}

const COMMON_TAGS = ['store.name', 'store.url', 'recipient.firstName', 'recipient.email'];

export const BUILT_IN_TEMPLATES: Record<string, BuiltInTemplate> = {
  'order-confirmation': define({
    key: 'order-confirmation',
    name: 'Order confirmation',
    allowedTags: [...COMMON_TAGS, 'order', 'customer.firstName'],
    allowedDataBlocks: ['orderSummary', 'orderLinks'],
    reason: 'You’re getting this because you placed an order at {{store.name}}.',
    template: {
      subject: 'Your {{store.name}} order {{order.code}} is confirmed',
      document: {
        version: 1,
        settings: { preheader: 'Thanks for your order. Here’s what you bought.' },
        sections: [
          {
            columns: [
              {
                blocks: [
                  { type: 'header' },
                  { type: 'heading', text: 'Thanks for your order, {{customer.firstName | "friend"}}' },
                  { type: 'text', content: [p('We’ve received your payment and we’re getting your order ready. Here’s a summary.')] },
                  { type: 'orderSummary' },
                  { type: 'orderLinks' },
                ],
              },
            ],
          },
        ],
      },
    },
  }),
  'order-shipped': define({
    key: 'order-shipped',
    name: 'Order shipped',
    allowedTags: [...COMMON_TAGS, 'order', 'shipment', 'customer.firstName'],
    allowedDataBlocks: ['shipment', 'orderLinks'],
    reason: 'You’re getting this because you placed an order at {{store.name}}.',
    template: {
      subject: 'Your {{store.name}} order {{order.code}} is on its way',
      document: {
        version: 1,
        settings: { preheader: 'Your order has shipped. Follow it with the tracking link inside.' },
        sections: [
          {
            columns: [
              {
                blocks: [
                  { type: 'header' },
                  { type: 'heading', text: 'Your order is on its way, {{customer.firstName | "friend"}}' },
                  { type: 'text', content: [p('Good news: we’ve shipped your order {{order.code}}. Here’s what’s in this shipment and how to follow it.')] },
                  { type: 'shipment' },
                  { type: 'orderLinks' },
                ],
              },
            ],
          },
        ],
      },
    },
  }),
  'order-delivered': define({
    key: 'order-delivered',
    name: 'Order delivered',
    allowedTags: [...COMMON_TAGS, 'order', 'shipment', 'customer.firstName'],
    allowedDataBlocks: ['shipment', 'orderLinks'],
    reason: 'You’re getting this because you placed an order at {{store.name}}.',
    template: {
      subject: 'Your {{store.name}} order {{order.code}} was delivered',
      document: {
        version: 1,
        settings: { preheader: 'Your order has arrived. We hope you enjoy it.' },
        sections: [
          {
            columns: [
              {
                blocks: [
                  { type: 'header' },
                  { type: 'heading', text: 'Your order has arrived, {{customer.firstName | "friend"}}' },
                  { type: 'text', content: [p('Your order {{order.code}} was delivered. We hope you love it. If something isn’t right, get in touch with {{store.name}} and we’ll help.')] },
                  { type: 'shipment' },
                  { type: 'orderLinks' },
                ],
              },
            ],
          },
        ],
      },
    },
  }),
  'team-invitation': define({
    key: 'team-invitation',
    name: 'Team invitation',
    allowedTags: ['storeName', 'inviterName', 'link'],
    allowedDataBlocks: [],
    reason: 'You’re getting this because {{inviterName}} invited you to {{storeName}} on EndofSzn.',
    template: {
      subject: '{{inviterName}} invited you to help run {{storeName}}',
      document: {
        version: 1,
        settings: { preheader: 'Join the team to manage the store together.' },
        sections: [
          {
            columns: [
              {
                blocks: [
                  { type: 'header' },
                  { type: 'heading', text: 'Join {{storeName}} on EndofSzn' },
                  { type: 'text', content: [p('{{inviterName}} invited you to help run {{storeName}}. Accept the invitation to get started.')] },
                  { type: 'button', label: 'Accept the invitation', href: '{{link}}' },
                  { type: 'text', colour: 'token:muted', content: [p('If you weren’t expecting this, you can ignore this email.')] },
                ],
              },
            ],
          },
        ],
      },
    },
  }),
  'auth-code': define({
    key: 'auth-code',
    name: 'Sign-in code',
    allowedTags: ['store.name', 'recipient.firstName', 'code', 'action', 'senderName'],
    allowedDataBlocks: ['code'],
    reason: 'You’re getting this because someone asked for a code for this email address. If it wasn’t you, ignore this email.',
    template: {
      // Never the code itself: subjects are kept in the sent-email record and shown in inbox previews.
      subject: 'Your {{senderName}} code',
      document: {
        version: 1,
        settings: { preheader: 'Use the code inside to {{action}}. It expires soon.' },
        sections: [
          {
            columns: [
              {
                blocks: [
                  { type: 'header' },
                  { type: 'heading', text: 'Your code' },
                  { type: 'text', content: [p('Hi {{recipient.firstName | "there"}}, use this code to {{action}}.')] },
                  { type: 'code' },
                  { type: 'text', colour: 'token:muted', content: [p('The code expires soon. Never share it with anyone.')] },
                ],
              },
            ],
          },
        ],
      },
    },
  }),
  alert: define({
    key: 'alert',
    name: 'Alert',
    allowedTags: ['store.name', 'recipient.firstName', 'event'],
    allowedDataBlocks: ['eventDetails'],
    reason: 'You’re getting this because of your notification settings in {{store.name}}. Change them in Settings > Notifications.',
    template: {
      subject: '{{store.name}}: {{event.title}}',
      document: {
        version: 1,
        settings: { preheader: '{{event.body}}' },
        sections: [{ columns: [{ blocks: [{ type: 'header' }, { type: 'eventDetails' }] }] }],
      },
    },
  }),
  digest: define({
    key: 'digest',
    name: 'Digest',
    allowedTags: ['store.name', 'recipient.firstName', 'count', 'period'],
    allowedDataBlocks: ['digestItems'],
    reason: 'You’re getting this because of your notification settings in {{store.name}}. Change them in Settings > Notifications.',
    template: {
      subject: '{{count}} updates from {{store.name}}',
      document: {
        version: 1,
        settings: { preheader: 'What happened in the last {{period}}.' },
        sections: [
          {
            columns: [
              {
                blocks: [
                  { type: 'header' },
                  { type: 'heading', level: 2, text: 'What happened in the last {{period}}' },
                  { type: 'digestItems' },
                ],
              },
            ],
          },
        ],
      },
    },
  }),
};

export function builtInTemplate(key: string): BuiltInTemplate {
  const template = BUILT_IN_TEMPLATES[key];
  if (!template) throw new Error(`No built-in email template "${key}"`);
  return template;
}
