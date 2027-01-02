import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSchema, GraphQLInputObjectType } from 'graphql';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { BASE, CATALOGUE, EVENT_TYPES, SCHEMA, checkEvent } = require('../dist/index.js');

test('every event type has a catalogue entry with a summary', () => {
  for (const type of EVENT_TYPES) {
    const definition = CATALOGUE[type];
    assert.ok(definition, `${type} has no catalogue entry`);
    assert.ok(definition.label && definition.description, `${type} needs a label and description`);
    for (const rule of definition.builtIn) assert.ok(rule.template && rule.channels.length, `${type}/${rule.key} needs a template and a channel`);
  }
});

test('built-in rule keys are unique', () => {
  const keys = EVENT_TYPES.flatMap(type => CATALOGUE[type].builtIn.map(rule => rule.key));
  assert.equal(new Set(keys).size, keys.length);
});

test('the schema stands alone with its base, and every field is described', () => {
  const schema = buildSchema(`${BASE}\n${SCHEMA}`);
  for (const root of [schema.getQueryType(), schema.getMutationType()]) {
    for (const field of Object.values(root.getFields())) {
      assert.ok(field.description, `${root.name}.${field.name} has no description`);
      for (const arg of field.args) assert.ok(arg.description, `${root.name}.${field.name}(${arg.name}) has no description`);
    }
  }
  // Input fields too: eos shows them as the flags' help (commerce's docs-check checks the same).
  for (const type of Object.values(schema.getTypeMap())) {
    if (!(type instanceof GraphQLInputObjectType) || type.name.startsWith('__')) continue;
    for (const field of Object.values(type.getFields())) assert.ok(field.description, `${type.name}.${field.name} has no description`);
  }
});

test('events are checked: a good one passes, a bad payload names the problem', () => {
  const event = {
    id: 'outbox:1',
    type: 'team.invitation',
    store: 'fahmee-bakery',
    occurredAt: new Date().toISOString(),
    actor: { kind: 'person', userId: '7', name: 'Pat' },
    subject: null,
    payload: { email: 'lee@example.com', storeName: 'Fahmee Bakery', inviterName: 'Pat', link: 'https://admin.example.com/join/abc' },
  };
  assert.equal(checkEvent(event).payload.storeName, 'Fahmee Bakery');
  assert.throws(() => checkEvent({ ...event, payload: { ...event.payload, email: 'not an email' } }), /email/i);
  assert.throws(() => checkEvent({ ...event, type: 'order.refunded' }), /type/);
});

test('the inbox summary of an order says what happened without personal data', () => {
  const summary = CATALOGUE['order.paid'].summary({
    order: { id: '42', code: 'A1B2', placedAt: new Date().toISOString(), lines: [{ name: 'Bun', variant: null, quantity: 3, total: { amount: 900, currency: 'CAD' }, image: null }], subtotal: { amount: 900, currency: 'CAD' }, shipping: { amount: 0, currency: 'CAD' }, tax: { amount: 0, currency: 'CAD' }, total: { amount: 900, currency: 'CAD' }, statusUrl: 'https://x.example/s', shippingAddress: null },
    customer: { email: 'alex@example.com', firstName: 'Alex' },
  });
  assert.equal(summary.title, 'Order A1B2 paid');
  assert.match(summary.body, /3 items/);
  assert.doesNotMatch(JSON.stringify(summary), /alex@example.com/);
  assert.equal(summary.link, '/dashboard/orders/42');
});

const shipped = {
  order: { id: '42', code: 'A1B2', statusUrl: 'https://checkout.example/s', shippingAddress: ['Alex Lee', '12 Main St'] },
  shipment: {
    id: '7',
    carrier: 'Canada Post',
    trackingNumber: '1234567890123456',
    trackingUrl: 'https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor=1234567890123456',
    at: '2027-01-02T15:00:00.000Z',
    lines: [{ name: 'Bun', variant: 'Box of 6', quantity: 2, image: null }],
    complete: false,
  },
  customer: { email: 'alex@example.com', firstName: 'Alex' },
};

test('shipped and delivered events are checked and email the shopper, switchable', () => {
  for (const type of ['order.shipped', 'order.delivered']) {
    const event = { id: `outbox:${type}`, type, store: 'fahmee-bakery', occurredAt: new Date().toISOString(), actor: { kind: 'person', userId: '7', name: 'Pat' }, subject: { kind: 'order', id: '42' }, payload: shipped };
    assert.equal(checkEvent(event).payload.shipment.carrier, 'Canada Post');
    assert.throws(() => checkEvent({ ...event, payload: { ...shipped, shipment: { ...shipped.shipment, trackingUrl: 'not a link' } } }), /trackingUrl/);
    assert.throws(() => checkEvent({ ...event, payload: { ...shipped, shipment: { ...shipped.shipment, trackingUrl: 'javascript:alert(1)' } } }), /trackingUrl/);
    assert.throws(() => checkEvent({ ...event, payload: { ...shipped, shipment: { ...shipped.shipment, lines: [] } } }), /lines/);
    const [rule] = CATALOGUE[type].builtIn;
    assert.deepEqual({ recipients: rule.recipients, sender: rule.sender, canDisable: rule.canDisable }, { recipients: { kind: 'contact' }, sender: 'store', canDisable: true });
  }
});

test('the shipment summary names the items, carrier and tracking number, and says when only part has gone', () => {
  const partial = CATALOGUE['order.shipped'].summary(shipped);
  assert.equal(partial.title, 'Order A1B2 partly shipped');
  assert.equal(partial.body, '2 items · Canada Post · 1234567890123456');
  assert.doesNotMatch(JSON.stringify(partial), /alex@example.com/);
  const delivered = CATALOGUE['order.delivered'].summary({ ...shipped, shipment: { ...shipped.shipment, carrier: null, trackingNumber: null, complete: true } });
  assert.equal(delivered.title, 'Order A1B2 delivered');
  assert.equal(delivered.body, '2 items');
});
