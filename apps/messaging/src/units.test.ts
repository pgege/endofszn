import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { checkConfig, config, deliverable } from './config';
import { insidePlatformDomain, PlatformDns } from './domains/route53';
import { quietHoursEnd } from './pipeline/preferences.service';
import { alertRuleInput } from './pipeline/rules.service';
import { ProviderError } from './providers/email-provider';
import { MailgunProvider } from './providers/mailgun/mailgun.provider';

const KEY = 'test-signing-key';
const sign = (timestamp: string, token: string) => createHmac('sha256', KEY).update(timestamp + token).digest('hex');
const now = () => String(Math.floor(Date.now() / 1000));

test('quiet hours hold an email until they end, across midnight and in the person’s time zone', () => {
  const quiet = { start: '22:00', end: '07:00', timeZone: 'America/Toronto' };
  // 23:30 in Toronto (04:30 UTC in winter): held until 07:00 Toronto, 12:00 UTC.
  assert.equal(quietHoursEnd(quiet, new Date('2026-12-30T04:30:00Z')).toISOString(), '2026-12-30T12:00:00.000Z');
  // 06:59 Toronto: one minute left.
  assert.equal(quietHoursEnd(quiet, new Date('2026-12-30T11:59:00Z')).toISOString(), '2026-12-30T12:00:00.000Z');
  // Noon Toronto: outside quiet hours, sent now.
  const noon = new Date('2026-12-30T17:00:00Z');
  assert.equal(quietHoursEnd(quiet, noon), noon);
  // Same-day hours (13:00–14:00 UTC).
  const lunch = { start: '13:00', end: '14:00', timeZone: 'UTC' };
  assert.equal(quietHoursEnd(lunch, new Date('2026-12-30T13:15:00Z')).toISOString(), '2026-12-30T14:00:00.000Z');
});

test('a Mailgun webhook is trusted only with a valid, fresh signature', () => {
  const provider = new MailgunProvider('api-key', KEY, 'https://api.mailgun.net', false);
  const timestamp = now();
  assert.equal(provider.verifySignature({ timestamp, token: 'abc', signature: sign(timestamp, 'abc') }), true);
  assert.equal(provider.verifySignature({ timestamp, token: 'abc', signature: sign(timestamp, 'abd') }), false);
  const old = String(Math.floor(Date.now() / 1000) - 3600);
  assert.equal(provider.verifySignature({ timestamp: old, token: 'abc', signature: sign(old, 'abc') }), false);
  assert.throws(() => provider.parseWebhook({ signature: { timestamp, token: 'x', signature: 'nope' }, 'event-data': {} }), (error: unknown) => error instanceof ProviderError && error.kind === 'refused');
});

test('Mailgun events map to what happened, with our delivery id', () => {
  const provider = new MailgunProvider('api-key', KEY, 'https://api.mailgun.net', false);
  const timestamp = now();
  const signature = { timestamp, token: 'tok', signature: sign(timestamp, 'tok') };
  const event = (data: Record<string, unknown>) => provider.parseWebhook({ signature, 'event-data': { id: 'e1', timestamp: Number(timestamp), recipient: 'Alex@Example.com', 'user-variables': { delivery: 'd_91' }, message: { headers: { 'message-id': 'm1@mail.x' } }, ...data } });
  assert.deepEqual({ ...event({ event: 'delivered' }), at: undefined }, { kind: 'delivered', deliveryId: 'd_91', providerMessageId: 'm1@mail.x', recipient: 'alex@example.com', domain: null, at: undefined, detail: null, eventId: 'e1' });
  assert.equal(event({ event: 'failed', severity: 'permanent', 'delivery-status': { description: 'No such mailbox' } })?.kind, 'bounced');
  assert.equal(event({ event: 'failed', severity: 'temporary' })?.kind, 'deferred');
  assert.equal(event({ event: 'complained' })?.kind, 'complained');
  assert.equal(event({ event: 'accepted' }), null);
});

test('sending through Mailgun: one form POST, on behalf of the store’s subaccount, in test mode when asked', async () => {
  const calls: Array<{ url: string; headers: Record<string, string>; body: FormData }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string>; body: FormData }) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return new Response(JSON.stringify({ id: '<abc@mail.store.example>', message: 'Queued' }), { status: 200 });
  }) as typeof fetch;
  try {
    const provider = new MailgunProvider('api-key', KEY, 'https://api.mailgun.net', true);
    const result = await provider.send({
      domain: 'fahmee.mail.dev.example.com',
      from: { name: 'Fahmee Bakery', address: 'hello@fahmee.mail.dev.example.com' },
      to: 'alex@example.com',
      replyTo: 'orders@fahmee.example',
      subject: 'Hi',
      html: '<p>Hi</p>',
      text: 'Hi',
      tags: ['order-confirmation'],
      variables: { delivery: 'd_1' },
      testMode: true,
      tenant: { store: 'fahmee', subaccount: 'sub_123' },
    });
    assert.equal(result.providerMessageId, 'abc@mail.store.example');
    assert.equal(calls[0].url, 'https://api.mailgun.net/v3/fahmee.mail.dev.example.com/messages');
    assert.equal(calls[0].headers['X-Mailgun-On-Behalf-Of'], 'sub_123');
    assert.equal(calls[0].body.get('o:testmode'), 'yes');
    assert.equal(calls[0].body.get('v:delivery'), 'd_1');
    assert.equal(calls[0].body.get('h:Reply-To'), 'orders@fahmee.example');
    assert.equal(calls[0].body.get('from'), 'Fahmee Bakery <hello@fahmee.mail.dev.example.com>');
  } finally {
    globalThis.fetch = original;
  }
});

test('a provider answering 5xx is retried; a 4xx is not', async () => {
  const original = globalThis.fetch;
  try {
    const provider = new MailgunProvider('api-key', KEY, 'https://api.mailgun.net', false);
    const email = { domain: 'd', from: { name: 'A', address: 'a@d' }, to: 'b@e.com', subject: 's', html: 'h', text: 't', tags: [], variables: {}, testMode: false, tenant: { store: null, subaccount: null } };
    globalThis.fetch = (async () => new Response('busy', { status: 503 })) as typeof fetch;
    await assert.rejects(provider.send(email), (error: unknown) => error instanceof ProviderError && error.kind === 'transient');
    globalThis.fetch = (async () => new Response(JSON.stringify({ message: 'to parameter is not a valid address' }), { status: 400 })) as typeof fetch;
    await assert.rejects(provider.send(email), (error: unknown) => error instanceof ProviderError && error.kind === 'permanent');
  } finally {
    globalThis.fetch = original;
  }
});

test('outside production, real email reaches only the allowlist', () => {
  const saved = { environment: config.environment, deliverTo: config.deliverTo };
  try {
    Object.assign(config, { environment: 'dev', deliverTo: ['dev.eos.test@gmail.com', '@fahmeebakery.ca'] });
    assert.equal(deliverable('dev.eos.test@gmail.com'), true);
    assert.equal(deliverable('Owner@FahmeeBakery.ca'), true);
    assert.equal(deliverable('stranger@gmail.com'), false);
    Object.assign(config, { environment: 'prod', deliverTo: [] });
    assert.equal(deliverable('stranger@gmail.com'), true);
  } finally {
    Object.assign(config, saved);
  }
});

test('production refuses the local provider and an allowlist', () => {
  const saved = { environment: config.environment, provider: config.provider, deliverTo: config.deliverTo, internalKey: config.internalKey };
  try {
    Object.assign(config, { environment: 'prod', provider: 'local', deliverTo: [], internalKey: 'k' });
    assert.throws(checkConfig, /production sends only through mailgun/);
    Object.assign(config, { provider: 'mailgun', deliverTo: ['a@b.c'], mailgun: { ...config.mailgun, apiKey: 'k', webhookSigningKey: 'k' } });
    assert.throws(checkConfig, /MESSAGING_DELIVER_TO is set/);
  } finally {
    Object.assign(config, saved);
  }
});

test('only the platform mail domain’s records are ever published', async () => {
  const saved = config.platformDomain;
  try {
    config.platformDomain = 'mail.dev.example.com';
    assert.equal(insidePlatformDomain('k1._domainkey.fahmee.mail.dev.example.com'), true);
    assert.equal(insidePlatformDomain('mail.dev.example.com.'), true);
    assert.equal(insidePlatformDomain('xmail.dev.example.com'), false);
    assert.equal(insidePlatformDomain('fahmeebakery.ca'), false);
    const dns = new PlatformDns();
    Object.defineProperty(dns, 'enabled', { get: () => true });
    await assert.rejects(dns.publish([{ type: 'TXT', host: 'fahmeebakery.ca', value: 'x', valid: false }]), /outside the platform mail domain/);
  } finally {
    config.platformDomain = saved;
  }
});

test('store alerts are checked before saving', () => {
  const valid = { name: 'Big orders', eventType: 'order.paid', recipients: { roles: ['owner'], people: [], addresses: ['support@shop.example'] }, channels: ['email'], frequency: 'daily', enabled: true };
  assert.equal(alertRuleInput.safeParse(valid).success, true);
  assert.equal(alertRuleInput.safeParse({ ...valid, eventType: 'auth.code' }).success, false, 'sign-in codes are not alertable');
  assert.equal(alertRuleInput.safeParse({ ...valid, recipients: { roles: [], people: [], addresses: [] } }).success, false, 'someone must get it');
  assert.equal(alertRuleInput.safeParse({ ...valid, recipients: { ...valid.recipients, addresses: ['not-an-email'] } }).success, false);
  assert.equal(alertRuleInput.safeParse({ ...valid, channels: [] }).success, false);
});
