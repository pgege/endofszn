import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { config } from './config';
import { PrismaService } from './database/prisma.service';
import { DigestsService } from './pipeline/digests.service';
import { LocalProvider } from './providers/local/local.provider';
import { QueuesService } from './queues/queues.service';

/**
 * The pipeline end to end against real Postgres, Redis and Mailpit (docker compose locally, services in CI), with the
 * local provider and a stand-in for commerce's store details route. Each run uses its own store codes and addresses.
 */

const run = Date.now().toString(36);
const STORE = `it-${run}`;
const OTHER = `it-${run}-other`;
const OWNER = { userId: `u-${run}`, name: 'Pat Owner', email: `pat-${run}@example.test`, role: 'owner' as const };
const mailpit = `http://localhost:${process.env.MAILPIT_WEB_PORT ?? 8025}`;

let app: INestApplication;
let base = '';
let commerce: Server;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let prisma: any;

async function waitFor<T>(what: string, check: () => Promise<T | null | undefined | false>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function email(to: string, subject: string) {
  return waitFor(`an email to ${to}`, async () => {
    const response = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages = [] } = (await response.json()) as { messages?: Array<{ ID: string; Subject: string }> };
    const match = messages.find(message => message.Subject.includes(subject));
    if (!match) return null;
    return (await (await fetch(`${mailpit}/api/v1/message/${match.ID}`)).json()) as { Subject: string; HTML: string; From: { Address: string; Name: string } };
  });
}

function event(type: string, store: string | null, payload: unknown, id = `it:${run}:${type}:${Math.random().toString(36).slice(2)}`) {
  return { id, type, store, occurredAt: new Date().toISOString(), actor: { kind: 'system', userId: null, name: null }, subject: null, payload };
}

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-key': config.internalKey, ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => null) };
}

const gql = (store: string, query: string, variables: Record<string, unknown> = {}, person = OWNER) =>
  post('/internal/messaging/graphql', { query, variables }, { 'x-messaging-store': store, 'x-messaging-person': Buffer.from(JSON.stringify({ ...person, platformAdmin: false })).toString('base64url') });

const order = (code: string, email: string) => ({
  order: {
    id: '42', code, placedAt: new Date().toISOString(),
    lines: [{ name: 'Hot cross buns', variant: 'Box of 6', quantity: 2, total: { amount: 2400, currency: 'CAD' }, image: null }],
    discounts: [], subtotal: { amount: 2400, currency: 'CAD' }, shipping: { amount: 500, currency: 'CAD' }, tax: { amount: 377, currency: 'CAD' }, total: { amount: 3277, currency: 'CAD' },
    statusUrl: `https://checkout.example.test/${STORE}/orders/${code}?token=t`, shippingAddress: null,
  },
  customer: { email, firstName: 'Alex' },
});

before(async () => {
  commerce = createServer((request, response) => {
    const code = decodeURIComponent(request.url?.split('/').pop() ?? '');
    if (request.headers['x-internal-key'] !== config.internalKey || ![STORE, OTHER].includes(code)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({ code, name: code === STORE ? 'Fahmee Test Bakery' : 'Other Store', address: code, supportEmail: `orders-${run}@example.test`, storefrontUrl: `https://${code}.example.test`, businessAddress: '12 Main St, Toronto', brand: { primary: '#B45309' }, team: [OWNER] }),
    );
  });
  await new Promise<void>(resolve => commerce.listen(0, resolve));
  config.commerceUrl = `http://localhost:${(commerce.address() as AddressInfo).port}`;
  config.provider = 'local';
  config.queuePrefix = `messaging-it-${run}`;
  app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
  await app.listen(0);
  base = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;
  prisma = app.get(PrismaService);
  for (const store of [STORE, OTHER]) {
    const created = await post('/internal/events', event('store.created', store, { store: { code: store, name: store, address: store, supportEmail: null, storefrontUrl: `https://${store}.example.test` }, owner: { userId: OWNER.userId, email: OWNER.email, name: OWNER.name } }));
    assert.equal(created.status, 202);
  }
  await waitFor('the store’s sending domain', () => prisma.domain.findFirst({ where: { store: STORE, status: 'VERIFIED' } }));
});

after(async () => {
  if (prisma) {
    for (const store of [STORE, OTHER]) {
      await prisma.event.deleteMany({ where: { store } });
      for (const model of ['rule', 'inboxItem', 'digestItem', 'preference', 'quietHours', 'suppression', 'domain', 'sender', 'limits', 'tenant', 'delivery']) await prisma[model].deleteMany({ where: { store } });
    }
    await prisma.event.deleteMany({ where: { id: { startsWith: `it:${run}` } } });
  }
  if (app) {
    const queues = app.get(QueuesService);
    for (const name of ['notify', 'send', 'digest', 'domains', 'maintenance'] as const) await queues.queue(name).obliterate({ force: true }).catch(() => undefined);
    await app.close();
  }
  commerce?.close();
});

test('a merchant sign-in code is emailed from EndofSzn, with the code', async () => {
  const to = `code-${run}@example.test`;
  assert.equal((await post('/internal/events', event('auth.code', null, { pool: 'merchant', trigger: 'sign-in', email: to, name: 'Pat', code: '482913' }))).status, 202);
  const mail = await email(to, 'Your EndofSzn code');
  assert.equal(mail.From.Name, 'EndofSzn');
  assert.doesNotMatch(mail.Subject, /482913/, 'the code is never in the subject (subjects are kept and shown in lists)');
  assert.match(mail.HTML, /482913/);
  assert.match(mail.HTML, /sign in/);
});

test('an event sent twice is stored and sent once', async () => {
  const to = `twice-${run}@example.test`;
  const once = event('auth.code', null, { pool: 'merchant', trigger: 'sign-in', email: to, name: null, code: '111222' });
  assert.equal((await post('/internal/events', once)).body.duplicate, false);
  assert.equal((await post('/internal/events', once)).body.duplicate, true);
  await email(to, 'Your EndofSzn code');
  assert.equal(await prisma.delivery.count({ where: { recipient: to } }), 1);
});

test('a bad event is refused with what is wrong', async () => {
  const refused = await post('/internal/events', event('order.paid', STORE, { order: {} }));
  assert.equal(refused.status, 400);
  assert.match(JSON.stringify(refused.body), /order/);
  assert.equal((await post('/internal/events', {}, { 'x-internal-key': 'wrong' })).status, 401);
});

test('an order confirmation goes out from the store’s own sender, in its brand, and owners see the order in the bell', async () => {
  const to = `alex-${run}@example.test`;
  await post('/internal/events', event('order.paid', STORE, order(`O${run}`, to)));
  const mail = await email(to, `O${run}`);
  assert.equal(mail.From.Address, `hello@${STORE}.${config.platformDomain}`);
  assert.equal(mail.From.Name, STORE);
  assert.match(mail.HTML, /#B45309/i);
  assert.match(mail.HTML, /Hot cross buns/);
  assert.match(mail.HTML, /12 Main St, Toronto/);
  const inbox = await waitFor('the owner’s notification', async () => {
    const result = await gql(STORE, '{ notifications { items { title link } totalItems } unreadNotificationCount }');
    return result.body.data.notifications.items.find((item: { title: string }) => item.title === `Order O${run} paid`) ? result.body.data : null;
  });
  assert.ok(inbox.unreadNotificationCount >= 1);
});

test('a store never sees another store’s notifications, and the person comes only from commerce’s headers', async () => {
  const other = await gql(OTHER, '{ notifications { items { title } } }');
  assert.equal(other.body.data.notifications.items.some((item: { title: string }) => item.title.includes(`O${run}`)), false);
  const noKey = await fetch(`${base}/internal/messaging/graphql`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-messaging-store': STORE }, body: JSON.stringify({ query: '{ unreadNotificationCount }' }) });
  assert.equal(noKey.status, 401);
});

test('a suppressed address gets nothing', async () => {
  const to = `bounced-${run}@example.test`;
  await prisma.suppression.create({ data: { store: '', address: to, reason: 'bounce' } });
  await post('/internal/events', event('auth.code', null, { pool: 'merchant', trigger: 'sign-in', email: to, name: null, code: '999000' }));
  const delivery: { error: string } = await waitFor('the suppressed delivery', () => prisma.delivery.findFirst({ where: { recipient: to, status: 'SUPPRESSED' } }));
  assert.match(delivery.error, /bounced before/);
});

test('the provider’s callbacks mark an email delivered, and a bounce stops future email', async () => {
  const to = `webhook-${run}@example.test`;
  await post('/internal/events', event('auth.code', null, { pool: 'merchant', trigger: 'sign-in', email: to, name: null, code: '333444' }));
  const delivery: { id: string } = await waitFor('the sent delivery', () => prisma.delivery.findFirst({ where: { recipient: to, status: 'SENT' } }));
  const callback = async (kind: string, eventId: string) => {
    const data = { kind, deliveryId: delivery.id, providerMessageId: null, recipient: to, domain: null, at: new Date().toISOString(), detail: kind === 'bounced' ? 'No such mailbox' : null, eventId };
    return post('/api/messaging/providers/local/events', { event: data, signature: LocalProvider.sign(data) });
  };
  assert.equal((await callback('delivered', `d-${run}`)).status, 200);
  assert.equal((await prisma.delivery.findUnique({ where: { id: delivery.id } })).status, 'DELIVERED');
  assert.equal((await callback('delivered', `d-${run}`)).body.repeat, true, 'a retried callback is ignored');
  await callback('bounced', `b-${run}`);
  assert.ok(await prisma.suppression.findUnique({ where: { store_address: { store: '', address: to } } }));
  const forged = await post('/api/messaging/providers/local/events', { event: { kind: 'delivered', deliveryId: delivery.id }, signature: 'forged' });
  assert.equal(forged.status, 406);
});

test('a person who chose a daily digest gets one email with their alerts', async () => {
  const saved = await gql(STORE, 'mutation($input: NotificationPreferenceInput!) { setNotificationPreference(input: $input) { frequency } }', { input: { eventType: 'order.paid', inApp: true, email: true, frequency: 'DAILY' } });
  assert.equal(saved.body.data.setNotificationPreference.frequency, 'DAILY');
  await post('/internal/events', event('order.paid', STORE, order(`D${run}`, `digest-shopper-${run}@example.test`)));
  await waitFor('the digest item', () => prisma.digestItem.findFirst({ where: { store: STORE, title: `Order D${run} paid` } }));
  assert.ok((await app.get(DigestsService).run('daily')) >= 1);
  const mail = await email(OWNER.email, 'updates from');
  assert.match(mail.HTML, new RegExp(`Order D${run} paid`));
});

test('store alerts: built-in ones can be switched off but not deleted; new ones can go to an outside address', async () => {
  const rules = (await gql(STORE, '{ alertRules { id name builtIn enabled } }')).body.data.alertRules;
  const builtIn = rules.find((rule: { builtIn: boolean }) => rule.builtIn);
  const refused = await gql(STORE, 'mutation($id: String!) { deleteAlertRule(id: $id) }', { id: builtIn.id });
  assert.match(refused.body.errors[0].message, /can’t be deleted/);
  const created = await gql(STORE, 'mutation($input: AlertRuleInput!) { createAlertRule(input: $input) { id name channels } }', {
    input: { name: 'Orders to support', eventType: 'order.paid', recipients: { roles: [], people: [], addresses: [`support-${run}@example.test`] }, channels: ['EMAIL'], frequency: 'INSTANT', enabled: true },
  });
  assert.deepEqual(created.body.data.createAlertRule.channels, ['EMAIL']);
  await post('/internal/events', event('order.paid', STORE, order(`S${run}`, `support-shopper-${run}@example.test`)));
  const mail = await email(`support-${run}@example.test`, `S${run}`);
  assert.match(mail.Subject, /Fahmee Test Bakery: Order S/);
});

test('a shopper code wears the named store’s brand but stays platform email: no store sees it, and the code is forgotten once sent', async () => {
  const to = `shopper-code-${run}@example.test`;
  const sent = await post('/internal/events', event('auth.code', null, { pool: 'shopper', trigger: 'forgot-password', email: to, name: 'Sam', code: '246810', brandStore: STORE }));
  assert.equal(sent.status, 202);
  const mail = await email(to, 'code');
  assert.equal(mail.From.Address, `hello@${STORE}.${config.platformDomain}`, 'sent in the store’s name');
  assert.match(mail.HTML, /246810/);
  assert.doesNotMatch(mail.Subject, /246810/);
  const delivery: { store: string | null } = await waitFor('the sent delivery', () => prisma.delivery.findFirst({ where: { recipient: to, status: 'SENT' } }));
  assert.equal(delivery.store, null, 'filed as platform email, never under the store');
  const listed = (await gql(STORE, '{ emailDeliveries(options: { recipient: "' + to + '" }) { totalItems items { subject } } }')).body.data.emailDeliveries;
  assert.equal(listed.totalItems, 0, 'the store’s team can’t see shoppers’ codes');
  const stored = await waitFor('the code to be forgotten', async () => {
    const row = await prisma.event.findUnique({ where: { id: sent.body.id } });
    return row && (row.payload as { code: unknown }).code === null ? row : null;
  });
  assert.equal((stored.payload as { email: string }).email, to);
});

test('a code naming a store that does not exist goes out as EndofSzn’s', async () => {
  const to = `made-up-${run}@example.test`;
  await post('/internal/events', event('auth.code', null, { pool: 'shopper', trigger: 'sign-in', email: to, name: null, code: '135790', brandStore: 'no-such-store' }));
  const mail = await email(to, 'code');
  assert.equal(mail.From.Name, 'EndofSzn');
});

test('a merchant code never wears a store’s brand, even when one is named', async () => {
  const to = `merchant-brand-${run}@example.test`;
  await post('/internal/events', event('auth.code', null, { pool: 'merchant', trigger: 'sign-in', email: to, name: null, code: '112233', brandStore: STORE }));
  const mail = await email(to, 'code');
  assert.equal(mail.From.Name, 'EndofSzn');
});

test('a code filed under a store is refused: codes are always platform events', async () => {
  const refused = await post('/internal/events', event('auth.code', STORE, { pool: 'shopper', trigger: 'sign-in', email: `x-${run}@example.test`, name: null, code: '000111' }));
  assert.equal(refused.status, 400);
  assert.match(JSON.stringify(refused.body), /belong to the platform/);
});
