import { Button, Column, Heading, Hr, Img, Link, Row, Section, Text } from '@react-email/components';
import type { CSSProperties, ReactNode } from 'react';
import type { Block, RichText, Span } from '../document';
import { colourOf, textOn, type Theme } from '../theme';
import { lookup } from '../merge-tags';

/** What every block needs while rendering: the theme, the email's data, and how to turn text into final text. */
export interface BlockContext {
  theme: Theme;
  storeName: string;
  data: Record<string, unknown>;
  assets: Record<string, string>;
  /** Merge tags applied; plain text in, plain text out. */
  text: (value: string) => string;
  /** A link made absolute (dashboard paths get the admin origin) with merge tags applied. */
  href: (value: string) => string;
}

interface Money {
  amount: number;
  currency: string;
}
interface OrderLine {
  name: string;
  variant: string | null;
  quantity: number;
  total: Money;
  image: string | null;
}
interface Order {
  code: string;
  lines: OrderLine[];
  discounts?: Array<{ description: string; amount: Money }>;
  subtotal: Money;
  shipping: Money;
  tax: Money;
  total: Money;
  statusUrl: string;
  shippingAddress: string[] | null;
}
interface Shipment {
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  lines: Array<Omit<OrderLine, 'total'>>;
}
interface Summary {
  title: string;
  body: string;
  link: string | null;
}

const money = (value: Money) => new Intl.NumberFormat('en', { style: 'currency', currency: value.currency }).format(value.amount / 100);
const SPACE = { small: 8, medium: 16, large: 32 } as const;

function Spans({ spans, ctx }: { spans: Span[]; ctx: BlockContext }) {
  return (
    <>
      {spans.map((span, index) => {
        let node: ReactNode = ctx.text(span.text);
        if (span.bold) node = <strong>{node}</strong>;
        if (span.italic) node = <em>{node}</em>;
        if (span.link) node = <Link href={ctx.href(span.link)} style={{ color: ctx.theme.primary, textDecoration: 'underline' }}>{node}</Link>;
        return <span key={index}>{node}</span>;
      })}
    </>
  );
}

function Rich({ content, ctx, style }: { content: RichText; ctx: BlockContext; style: CSSProperties }) {
  return (
    <>
      {content.map((part, index) => {
        if (part.kind === 'paragraph') {
          return (
            <Text key={index} style={{ ...style, margin: '0 0 12px' }}>
              <Spans spans={part.spans} ctx={ctx} />
            </Text>
          );
        }
        const Tag = part.kind === 'numbers' ? 'ol' : 'ul';
        return (
          <Tag key={index} style={{ ...style, margin: '0 0 12px', paddingLeft: 22 }}>
            {part.items.map((item, itemIndex) => (
              <li key={itemIndex} style={{ margin: '0 0 4px' }}>
                <Spans spans={item} ctx={ctx} />
              </li>
            ))}
          </Tag>
        );
      })}
    </>
  );
}

function OrderSummary({ ctx }: { ctx: BlockContext }) {
  const order = lookup(ctx.data, 'order') as Order | undefined;
  if (!order) return null;
  const cell: CSSProperties = { fontFamily: ctx.theme.bodyFont, fontSize: 14, color: ctx.theme.text, padding: '6px 0' };
  const totals: Array<[string, Money, boolean]> = [
    ['Subtotal', order.subtotal, false],
    ...(order.discounts ?? []).map((discount): [string, Money, boolean] => [discount.description, discount.amount, false]),
    ['Shipping', order.shipping, false],
    ['Tax', order.tax, false],
    ['Total', order.total, true],
  ];
  return (
    <Section style={{ margin: '8px 0 16px' }}>
      <Text style={{ ...cell, fontWeight: 600, margin: '0 0 8px' }}>Order {order.code}</Text>
      {order.lines.map((line, index) => (
        <Row key={index} style={{ borderTop: `1px solid ${ctx.theme.border}` }}>
          {line.image ? (
            <Column style={{ width: 64, padding: '8px 12px 8px 0' }}>
              <Img src={line.image} width={56} height={56} alt={line.name} style={{ borderRadius: ctx.theme.radius, objectFit: 'cover' }} />
            </Column>
          ) : null}
          <Column style={cell}>
            {line.name}
            {line.variant ? <span style={{ color: ctx.theme.muted }}> · {line.variant}</span> : null}
            <span style={{ color: ctx.theme.muted }}> × {line.quantity}</span>
          </Column>
          <Column style={{ ...cell, textAlign: 'right', whiteSpace: 'nowrap' }}>{money(line.total)}</Column>
        </Row>
      ))}
      {totals.map(([label, value, strong]) => (
        <Row key={label} style={label === 'Subtotal' ? { borderTop: `1px solid ${ctx.theme.border}` } : undefined}>
          <Column style={{ ...cell, fontWeight: strong ? 600 : 400 }}>{label}</Column>
          <Column style={{ ...cell, textAlign: 'right', fontWeight: strong ? 600 : 400 }}>{money(value)}</Column>
        </Row>
      ))}
      {order.shippingAddress?.length ? (
        <Text style={{ ...cell, color: ctx.theme.muted, margin: '12px 0 0' }}>
          Shipping to:
          <br />
          {order.shippingAddress.map((line, index) => (
            <span key={index}>
              {line}
              <br />
            </span>
          ))}
        </Text>
      ) : null}
    </Section>
  );
}

function ShipmentDetails({ ctx }: { ctx: BlockContext }) {
  const shipment = lookup(ctx.data, 'shipment') as Shipment | undefined;
  if (!shipment) return null;
  const { theme } = ctx;
  const cell: CSSProperties = { fontFamily: theme.bodyFont, fontSize: 14, color: theme.text, padding: '6px 0' };
  const facts: Array<[string, string]> = [
    ...(shipment.carrier ? [['Carrier', shipment.carrier] as [string, string]] : []),
    ...(shipment.trackingNumber ? [['Tracking number', shipment.trackingNumber] as [string, string]] : []),
  ];
  return (
    <Section style={{ margin: '8px 0 16px' }}>
      {facts.map(([label, value]) => (
        <Row key={label}>
          <Column style={{ ...cell, color: theme.muted, width: 140 }}>{label}</Column>
          <Column style={{ ...cell, fontWeight: 600 }}>{value}</Column>
        </Row>
      ))}
      {shipment.trackingUrl ? (
        <Section style={{ margin: '12px 0 16px' }}>
          <Button
            href={shipment.trackingUrl}
            style={{ backgroundColor: theme.primary, color: textOn(theme.primary), fontFamily: theme.bodyFont, fontSize: 15, fontWeight: 600, padding: '12px 22px', borderRadius: theme.radius, textDecoration: 'none' }}
          >
            Track your parcel
          </Button>
        </Section>
      ) : null}
      <Text style={{ ...cell, fontWeight: 600, margin: '8px 0 4px' }}>In this shipment</Text>
      {shipment.lines.map((line, index) => (
        <Row key={index} style={{ borderTop: `1px solid ${theme.border}` }}>
          {line.image ? (
            <Column style={{ width: 64, padding: '8px 12px 8px 0' }}>
              <Img src={line.image} width={56} height={56} alt={line.name} style={{ borderRadius: theme.radius, objectFit: 'cover' }} />
            </Column>
          ) : null}
          <Column style={cell}>
            {line.name}
            {line.variant ? <span style={{ color: theme.muted }}> · {line.variant}</span> : null}
            <span style={{ color: theme.muted }}> × {line.quantity}</span>
          </Column>
        </Row>
      ))}
    </Section>
  );
}

function Summaries({ items, ctx }: { items: Summary[]; ctx: BlockContext }) {
  return (
    <Section style={{ margin: '0 0 12px' }}>
      {items.map((item, index) => (
        <Section key={index} style={{ borderLeft: `3px solid ${ctx.theme.primary}`, padding: '4px 0 4px 12px', margin: '0 0 12px' }}>
          <Text style={{ fontFamily: ctx.theme.bodyFont, fontSize: 15, fontWeight: 600, color: ctx.theme.text, margin: 0 }}>{item.title}</Text>
          {item.body ? <Text style={{ fontFamily: ctx.theme.bodyFont, fontSize: 14, color: ctx.theme.muted, margin: '2px 0 0' }}>{item.body}</Text> : null}
          {item.link ? (
            <Link href={ctx.href(item.link)} style={{ fontFamily: ctx.theme.bodyFont, fontSize: 14, color: ctx.theme.primary }}>
              Open
            </Link>
          ) : null}
        </Section>
      ))}
    </Section>
  );
}

export function BlockView({ block, ctx }: { block: Block; ctx: BlockContext }) {
  const { theme } = ctx;
  const body: CSSProperties = { fontFamily: theme.bodyFont, fontSize: 16, lineHeight: '1.6', color: theme.text };
  switch (block.type) {
    case 'header':
      return (
        <Section style={{ textAlign: block.align, padding: '0 0 16px' }}>
          {theme.logoUrl ? <Img src={theme.logoUrl} alt={ctx.storeName} height={40} style={{ display: 'inline-block', height: 40, width: 'auto' }} /> : null}
          {block.showName && !theme.logoUrl ? (
            <Text style={{ fontFamily: theme.headingFont, fontSize: 20, fontWeight: 700, color: theme.text, margin: 0 }}>{ctx.storeName}</Text>
          ) : null}
        </Section>
      );
    case 'heading': {
      const size = { 1: 28, 2: 22, 3: 18 }[block.level];
      return (
        <Heading as={`h${block.level}`} style={{ fontFamily: theme.headingFont, fontSize: size, lineHeight: '1.25', color: theme.text, textAlign: block.align, margin: '0 0 12px' }}>
          {ctx.text(block.text)}
        </Heading>
      );
    }
    case 'text':
      return <Rich content={block.content} ctx={ctx} style={{ ...body, textAlign: block.align, color: colourOf(theme, block.colour, theme.text) }} />;
    case 'image': {
      const src = ctx.assets[block.asset];
      if (!src) return null;
      const image = <Img src={src} alt={ctx.text(block.alt)} width={block.width ?? 536} style={{ maxWidth: '100%', height: 'auto', borderRadius: theme.radius, display: 'inline-block' }} />;
      return <Section style={{ textAlign: block.align, margin: '0 0 16px' }}>{block.link ? <Link href={ctx.href(block.link)}>{image}</Link> : image}</Section>;
    }
    case 'button': {
      const background = colourOf(theme, block.colour, theme.primary);
      return (
        <Section style={{ textAlign: block.align, margin: '8px 0 20px' }}>
          <Button
            href={ctx.href(block.href)}
            style={{ backgroundColor: background, color: textOn(background), fontFamily: theme.bodyFont, fontSize: 15, fontWeight: 600, padding: '12px 22px', borderRadius: theme.radius, textDecoration: 'none' }}
          >
            {ctx.text(block.label)}
          </Button>
        </Section>
      );
    }
    case 'divider':
      return <Hr style={{ borderColor: theme.border, margin: '16px 0' }} />;
    case 'spacer':
      return <Section style={{ height: SPACE[block.size], lineHeight: `${SPACE[block.size]}px` }}>&nbsp;</Section>;
    case 'social':
      return (
        <Section style={{ textAlign: block.align, margin: '0 0 12px' }}>
          {block.links.map((link, index) => (
            <Link key={index} href={ctx.href(link.href)} style={{ fontFamily: theme.bodyFont, fontSize: 14, color: theme.primary, margin: '0 8px' }}>
              {ctx.text(link.label)}
            </Link>
          ))}
        </Section>
      );
    case 'orderSummary':
      return <OrderSummary ctx={ctx} />;
    case 'shipment':
      return <ShipmentDetails ctx={ctx} />;
    case 'orderLinks': {
      const url = lookup(ctx.data, 'order.statusUrl') as string | undefined;
      if (!url) return null;
      return (
        <Section style={{ margin: '8px 0 20px' }}>
          <Button href={url} style={{ backgroundColor: theme.primary, color: textOn(theme.primary), fontFamily: theme.bodyFont, fontSize: 15, fontWeight: 600, padding: '12px 22px', borderRadius: theme.radius, textDecoration: 'none' }}>
            View your order
          </Button>
        </Section>
      );
    }
    case 'code': {
      const code = lookup(ctx.data, 'code') as string | undefined;
      return (
        <Text style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 32, fontWeight: 700, letterSpacing: '6px', color: theme.text, background: theme.paper, borderRadius: theme.radius, padding: '16px 0', textAlign: 'center', margin: '8px 0 20px' }}>
          {code ?? ''}
        </Text>
      );
    }
    case 'eventDetails': {
      const event = lookup(ctx.data, 'event') as Summary | undefined;
      return event ? <Summaries items={[event]} ctx={ctx} /> : null;
    }
    case 'digestItems': {
      const items = (lookup(ctx.data, 'items') as Summary[] | undefined) ?? [];
      return <Summaries items={items} ctx={ctx} />;
    }
  }
}
