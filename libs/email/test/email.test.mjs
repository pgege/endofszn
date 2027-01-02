import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { BUILT_IN_TEMPLATES, builtInTemplate, checkDocument, lint, render, applyMergeTags } = require('../dist/index.js');

const money = amount => ({ amount, currency: 'CAD' });
const order = {
  id: '42', code: 'A1B2', placedAt: '2026-12-30T10:00:00.000Z',
  lines: [{ name: 'Hot cross buns', variant: 'Box of 6', quantity: 2, total: money(2400), image: null }],
  subtotal: money(2400), shipping: money(500), tax: money(377), total: money(3277),
  statusUrl: 'https://fahmee-bakery.endofszn.com/order/A1B2?t=x', shippingAddress: ['12 Main St', 'Toronto ON'],
};
const base = { brand: { primary: '#B45309' }, senderName: 'Fahmee Bakery', adminOrigin: 'https://admin.endofszn.com', footer: { kind: 'transactional', businessAddress: '12 Main St, Toronto', reason: 'Because you ordered.' } };

test('every built-in template passes its own checks', () => {
  for (const built of Object.values(BUILT_IN_TEMPLATES)) {
    assert.deepEqual(lint(built.template, { allowedTags: built.allowedTags, allowedDataBlocks: built.allowedDataBlocks }), [], built.key);
  }
});

test('the order confirmation shows the order, the brand colour and the shopper name', async () => {
  const email = await render({ ...base, template: builtInTemplate('order-confirmation').template, data: { order, customer: { firstName: 'Alex' }, store: { name: 'Fahmee Bakery' } } });
  assert.equal(email.subject, 'Your Fahmee Bakery order A1B2 is confirmed');
  assert.match(email.html, /Thanks for your order, Alex/);
  assert.match(email.html, /Hot cross buns/);
  assert.match(email.html, /CA\$32\.77|\$32\.77/);
  assert.match(email.html, /#B45309/i);
  assert.match(email.text, /View your order/);
});

test('a missing first name uses the fallback', async () => {
  const email = await render({ ...base, template: builtInTemplate('order-confirmation').template, data: { order, customer: { firstName: null }, store: { name: 'Fahmee Bakery' } } });
  assert.match(email.html, /Thanks for your order, friend/);
});

const shipment = {
  id: '7', carrier: 'Canada Post', trackingNumber: '1234567890123456',
  trackingUrl: 'https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor=1234567890123456',
  at: '2027-01-02T15:00:00.000Z', lines: [{ name: 'Hot cross buns', variant: 'Box of 6', quantity: 2, image: null }], complete: true,
};
const shippedOrder = { id: '42', code: 'A1B2', statusUrl: order.statusUrl, shippingAddress: null };

test('the shipped email shows the carrier, the tracking number, a tracking button and the items', async () => {
  const email = await render({ ...base, template: builtInTemplate('order-shipped').template, data: { order: shippedOrder, shipment, customer: { firstName: 'Alex' }, store: { name: 'Fahmee Bakery' } } });
  assert.equal(email.subject, 'Your Fahmee Bakery order A1B2 is on its way');
  assert.match(email.html, /Your order is on its way, Alex/);
  assert.match(email.html, /Canada Post/);
  assert.match(email.html, /1234567890123456/);
  assert.match(email.html, /href="https:\/\/www\.canadapost-postescanada\.ca\/track-reperage\/en#\/search\?searchFor=1234567890123456"/);
  assert.match(email.html, /Hot cross buns/);
  assert.match(email.text, /Track your parcel/);
  assert.match(email.text, /View your order/);
});

test('a shipment with no carrier or tracking still lists what was sent, with no tracking button', async () => {
  const email = await render({ ...base, template: builtInTemplate('order-delivered').template, data: { order: shippedOrder, shipment: { ...shipment, carrier: null, trackingNumber: null, trackingUrl: null }, customer: { firstName: null }, store: { name: 'Fahmee Bakery' } } });
  assert.equal(email.subject, 'Your Fahmee Bakery order A1B2 was delivered');
  assert.match(email.html, /Your order has arrived, friend/);
  assert.match(email.html, /Hot cross buns/);
  assert.doesNotMatch(email.text, /Track your parcel|Tracking number|Carrier/);
});

test('text from people or events can never become markup', async () => {
  const email = await render({ ...base, template: builtInTemplate('order-confirmation').template, data: { order, customer: { firstName: '<script>alert(1)</script>' }, store: { name: 'Fahmee Bakery' } } });
  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.html, /&lt;script&gt;/);
});

test('unsafe links are replaced, dashboard paths become absolute', async () => {
  const template = { subject: 'x', document: { version: 1, sections: [{ columns: [{ blocks: [{ type: 'button', label: 'Bad', href: 'javascript:alert(1)' }, { type: 'button', label: 'Open', href: '/dashboard/orders/42' }] }] }] } };
  const parsed = checkDocument(template.document);
  const email = await render({ ...base, template: { subject: 'x', document: parsed.document }, data: {} });
  assert.doesNotMatch(email.html, /javascript:/);
  assert.match(email.html, /https:\/\/admin\.endofszn\.com\/dashboard\/orders\/42/);
});

test('campaign batches get Mailgun recipient variables', () => {
  assert.equal(applyMergeTags('Hi {{contact.firstName | "there"}} from {{store.name}}', { store: { name: 'Fahmee' } }, 'mailgun', ['contact']), 'Hi %recipient.contact_firstName% from Fahmee');
});

test('marketing email gets an unsubscribe link and must have an address', async () => {
  const built = builtInTemplate('alert');
  const email = await render({ ...base, template: built.template, data: { event: { title: 'Hi', body: '', link: null }, store: { name: 'F' } }, footer: { kind: 'marketing', businessAddress: '1 Road', reason: 'Subscribed.', unsubscribeUrl: 'https://x.example/u/t', preferencesUrl: null } });
  assert.match(email.html, /https:\/\/x\.example\/u\/t/);
  const checks = lint(built.template, { allowedTags: built.allowedTags, allowedDataBlocks: built.allowedDataBlocks, marketing: { businessAddress: '' } });
  assert.ok(checks.some(check => check.path === 'footer'));
});

test('checks name the problem, where it is and the fix', () => {
  const template = { subject: 'Hi {{nobody}}', document: { version: 1, settings: { background: 'token:paper', contentBackground: 'token:surface' }, sections: [{ style: { padding: 'medium' }, columns: [{ blocks: [{ type: 'image', asset: '1', alt: ' ', align: 'left' }, { type: 'orderSummary' }] }] }] } };
  const checks = lint(template, { allowedTags: ['store.name'], allowedDataBlocks: [] });
  assert.ok(checks.find(check => check.path === 'subject' && /nobody/.test(check.message)));
  assert.ok(checks.find(check => check.path === 'sections[0].columns[0].blocks[0].alt'));
  assert.ok(checks.find(check => check.path === 'sections[0].columns[0].blocks[1]' && check.fix));
});

test('an invalid document reports problems by path', () => {
  const result = checkDocument({ version: 1, sections: [{ columns: [{ blocks: [{ type: 'button', label: '' }] }] }] });
  assert.equal(result.document, null);
  assert.ok(result.problems.some(problem => problem.path.startsWith('sections[0].columns[0].blocks[0]')));
});
