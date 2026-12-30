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
import { DomainsService } from './domains/domains.service';
import { DigestsService } from './pipeline/digests.service';
import { NotifyService } from './pipeline/notify.service';
import { PLATFORM } from './pipeline/rules.service';
import { LocalProvider } from './providers/local/local.provider';
import { QueuesService } from './queues/queues.service';
import { SendService } from './sending/send.service';
import { CommerceClient } from './stores/commerce.client';
import { WebhooksService } from './webhooks/webhooks.service';

/**
 * The pipeline end to end against real Postgres, Redis and Mailpit (docker compose locally, services in CI), with the
 * local provider and a stand-in for commerce's store details route. Each run uses its own store codes and addresses.
 */

const run = Date.now().toString(36);
const STORE = `it-${run}`;
const OTHER = `it-${run}-other`;
/** A store that takes an address another store gave up. */
const THIRD = `it-${run}-third`;
const OWNER = { userId: `u-${run}`, name: 'Pat Owner', email: `pat-${run}@example.test`, role: 'owner' as const };
const mailpit = `http://localhost:${process.env.MAILPIT_WEB_PORT ?? 8025}`;

let app: INestApplication;
let base = '';
let commerce: Server;
/** While true, the stand-in for commerce answers 503, as commerce does while it restarts. */
let commerceDown = false;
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
    if (commerceDown) {
      response.writeHead(503).end();
      return;
    }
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
    for (const store of [STORE, OTHER, THIRD]) {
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

test('a shopper code comes from EndofSzn as platform email: no store sees it, and the code is forgotten once sent', async () => {
  const to = `shopper-code-${run}@example.test`;
  const sent = await post('/internal/events', event('auth.code', null, { pool: 'shopper', trigger: 'forgot-password', email: to, name: 'Sam', code: '246810' }));
  assert.equal(sent.status, 202);
  const mail = await email(to, 'Your EndofSzn code');
  assert.equal(mail.From.Name, 'EndofSzn');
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

test('a code filed under a store is refused: codes are always platform events', async () => {
  const refused = await post('/internal/events', event('auth.code', STORE, { pool: 'shopper', trigger: 'sign-in', email: `x-${run}@example.test`, name: null, code: '000111' }));
  assert.equal(refused.status, 400);
  assert.match(JSON.stringify(refused.body), /belong to the platform/);
});

test('an event stored by a request that then failed is finished by the producer’s retry', async () => {
  const to = `half-done-${run}@example.test`;
  const half = event('auth.code', null, { pool: 'merchant', trigger: 'sign-in', email: to, name: null, code: '555666' });
  // As if the first request stored the event and failed before queueing it.
  await prisma.event.create({ data: { id: half.id, store: null, type: half.type, actor: half.actor, subject: null, payload: half.payload, occurredAt: new Date(half.occurredAt) } });
  const retried = await post('/internal/events', half);
  assert.equal(retried.body.duplicate, true);
  await email(to, 'Your EndofSzn code');
});

test('a delivery left waiting without a send job is queued when its notify job runs again', async () => {
  const to = `no-job-${run}@example.test`;
  const stranded = event('auth.code', null, { pool: 'merchant', trigger: 'sign-in', email: to, name: null, code: '777888' });
  await prisma.event.create({ data: { id: stranded.id, store: null, type: stranded.type, actor: stranded.actor, subject: null, payload: stranded.payload, occurredAt: new Date(stranded.occurredAt) } });
  const rule = await prisma.rule.findFirst({ where: { store: PLATFORM, builtInKey: 'auth-code' } });
  // As if the first notify run created the delivery and failed before queueing its send.
  await prisma.delivery.create({ data: { store: null, eventId: stranded.id, ruleId: rule.id, recipient: to, template: 'auth-code', sender: 'platform', status: 'QUEUED', sendAfter: new Date() } });
  await app.get(NotifyService).notify(stranded.id);
  await email(to, 'Your EndofSzn code');
});

test('commerce being briefly unreachable is retried, never a failed email', async () => {
  const to = `retry-${run}@example.test`;
  const paid = event('order.paid', OTHER, order(`R${run}`, to));
  await prisma.event.create({ data: { id: paid.id, store: OTHER, type: paid.type, actor: paid.actor, subject: null, payload: paid.payload, occurredAt: new Date(paid.occurredAt) } });
  const delivery = await prisma.delivery.create({ data: { store: OTHER, eventId: paid.id, ruleId: null, recipient: to, template: 'order-confirmation', sender: 'store', status: 'QUEUED', sendAfter: new Date() } });
  app.get(CommerceClient).forget(OTHER);
  commerceDown = true;
  const job = { data: { deliveryId: delivery.id }, attemptsMade: 0, opts: { attempts: 8 }, token: 'test' };
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await assert.rejects((app.get(SendService) as any).process(job));
  } finally {
    commerceDown = false;
  }
  const after = await prisma.delivery.findUnique({ where: { id: delivery.id } });
  assert.equal(after.status, 'QUEUED', 'left for the next attempt');
  assert.equal(after.attempts, 1);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (app.get(SendService) as any).process({ ...job, attemptsMade: 1 });
  await email(to, `R${run}`);
});

test('a webhook that failed to apply is applied when the provider retries it', async () => {
  const to = `webhook-retry-${run}@example.test`;
  await post('/internal/events', event('auth.code', null, { pool: 'merchant', trigger: 'sign-in', email: to, name: null, code: '121212' }));
  const delivery: { id: string } = await waitFor('the sent delivery', () => prisma.delivery.findFirst({ where: { recipient: to, status: 'SENT' } }));
  const data = { kind: 'bounced', deliveryId: delivery.id, providerMessageId: null, recipient: to, domain: null, at: new Date().toISOString(), detail: 'No such mailbox', eventId: `retry-${run}` };
  const webhooks = app.get(WebhooksService);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = webhooks as any;
  const apply = service.apply;
  service.apply = async () => {
    throw new Error('database unavailable');
  };
  try {
    assert.equal((await post('/api/messaging/providers/local/events', { event: data, signature: LocalProvider.sign(data) })).status, 500);
  } finally {
    service.apply = apply;
  }
  const retried = await post('/api/messaging/providers/local/events', { event: data, signature: LocalProvider.sign(data) });
  assert.equal(retried.status, 200);
  assert.notEqual(retried.body?.repeat, true);
  assert.ok(await prisma.suppression.findUnique({ where: { store_address: { store: '', address: to } } }), 'the bounce was recorded');
});

test('a store alert keeps its own channels: someone who wants order emails gets none from an in-app-only alert', async () => {
  await gql(STORE, 'mutation($input: NotificationPreferenceInput!) { setNotificationPreference(input: $input) { email } }', { input: { eventType: 'order.paid', inApp: true, email: true, frequency: 'INSTANT' } });
  const created = await gql(STORE, 'mutation($input: AlertRuleInput!) { createAlertRule(input: $input) { id } }', {
    input: { name: 'Orders in the bell', eventType: 'order.paid', recipients: { roles: ['OWNER'], people: [], addresses: [] }, channels: ['IN_APP'], frequency: 'INSTANT', enabled: true },
  });
  const ruleId = created.body.data.createAlertRule.id;
  const paid = await post('/internal/events', event('order.paid', STORE, order(`C${run}`, `channels-shopper-${run}@example.test`)));
  await email(OWNER.email, `C${run}`);
  assert.equal(await prisma.delivery.count({ where: { eventId: paid.body.id, ruleId } }), 0, 'the in-app-only alert sent no email');
  assert.equal(await prisma.delivery.count({ where: { eventId: paid.body.id, recipient: OWNER.email } }), 1, 'the person’s own order alert did');
});

test('an address another store gave up is taken back for the store that now has it', async () => {
  const domains = app.get(DomainsService);
  await domains.storeUpdated({ code: OTHER, name: 'Other Store', address: `${OTHER}-moved`, supportEmail: null, storefrontUrl: `https://${OTHER}-moved.example.test` });
  const name = domains.storeDomainName(OTHER);
  assert.ok((await prisma.domain.findUnique({ where: { name } })).retireAt, 'the old domain is retiring');
  await domains.provisionStore({ code: THIRD, name: 'Third Store', address: OTHER, supportEmail: null, storefrontUrl: `https://${OTHER}.example.test` }, OWNER.email);
  const taken = await prisma.domain.findUnique({ where: { name } });
  assert.equal(taken.store, THIRD);
  assert.equal(taken.retireAt, null);
  const sender = await prisma.sender.findUnique({ where: { store: THIRD } });
  assert.equal(sender.domainId, taken.id);
  const otherSender = await prisma.sender.findUnique({ where: { store: OTHER } });
  assert.notEqual(otherSender.domainId, taken.id, 'the store that moved keeps its new domain');
});
