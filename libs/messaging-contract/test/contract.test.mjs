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
