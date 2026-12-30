import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { handle } = require('../dist/handler.js');

const MERCHANT = 'us-east-1_Merchant1';
const SHOPPER = 'us-east-1_Shopper1';

function fakes(overrides = {}) {
  const posted = [];
  return {
    posted,
    deps: {
      decrypt: async ciphertext => (ciphertext === 'ENCRYPTED' ? '482913' : ciphertext === 'TEMP' ? 'a&amp;b&lt;c' : 'wrong'),
      internalKey: async () => 'internal-key',
      post: async (url, init) => {
        posted.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        return { ok: true, status: 202, text: async () => '' };
      },
      env: { MERCHANT_ISSUER: `https://cognito-idp.us-east-1.amazonaws.com/${MERCHANT}`, SHOPPER_ISSUER: `https://cognito-idp.us-east-1.amazonaws.com/${SHOPPER}`, MESSAGING_URL: 'http://messaging.local:3104' },
      now: () => new Date('2026-12-30T12:00:00Z'),
      ...overrides,
    },
  };
}

const event = (triggerSource, userPoolId, extra = {}) => ({
  triggerSource,
  userPoolId,
  userName: 'abc-123',
  request: { type: 'customEmailSenderRequestV1', code: 'ENCRYPTED', userAttributes: { email: 'pat@example.com', given_name: 'Pat' }, ...extra },
});

test('a merchant sign-in code goes to messaging as an auth.code event, decrypted, with the internal key', async () => {
  const { posted, deps } = fakes();
  await handle(event('CustomEmailSender_Authentication', MERCHANT), deps);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, 'http://messaging.local:3104/internal/events');
  assert.equal(posted[0].headers['x-internal-key'], 'internal-key');
  assert.deepEqual(posted[0].body.payload, { pool: 'merchant', trigger: 'sign-in', email: 'pat@example.com', name: 'Pat', code: '482913', brandStore: null });
  assert.equal(posted[0].body.store, null);
  assert.equal(posted[0].body.type, 'auth.code');
});

test('every code trigger maps to its kind of email', async () => {
  const cases = { CustomEmailSender_SignUp: 'sign-up', CustomEmailSender_ResendCode: 'sign-up', CustomEmailSender_ForgotPassword: 'forgot-password', CustomEmailSender_UpdateUserAttribute: 'verify-email', CustomEmailSender_VerifyUserAttribute: 'verify-email', CustomEmailSender_AdminCreateUser: 'admin-created' };
  for (const [source, trigger] of Object.entries(cases)) {
    const { posted, deps } = fakes();
    await handle(event(source, MERCHANT), deps);
    assert.equal(posted[0].body.payload.trigger, trigger, source);
  }
});

test('a shopper code carries the store the web app passed only as its brand; the event stays the platform’s', async () => {
  const { posted, deps } = fakes();
  await handle(event('CustomEmailSender_SignUp', SHOPPER, { clientMetadata: { store: 'fahmee-bakery' } }), deps);
  assert.equal(posted[0].body.store, null, 'a code is never filed under a store');
  assert.equal(posted[0].body.payload.brandStore, 'fahmee-bakery');
  assert.equal(posted[0].body.payload.pool, 'shopper');
});

test('a merchant code never takes a brand from client metadata, and odd store names are ignored', async () => {
  const merchant = fakes();
  await handle(event('CustomEmailSender_Authentication', MERCHANT, { clientMetadata: { store: 'someone-else' } }), merchant.deps);
  assert.equal(merchant.posted[0].body.store, null);
  assert.equal(merchant.posted[0].body.payload.brandStore, null);
  const odd = fakes();
  await handle(event('CustomEmailSender_SignUp', SHOPPER, { clientMetadata: { store: '../Other Store' } }), odd.deps);
  assert.equal(odd.posted[0].body.payload.brandStore, null);
});

test('temporary passwords are unescaped', async () => {
  const { posted, deps } = fakes();
  await handle(event('CustomEmailSender_AdminCreateUser', MERCHANT, { code: 'TEMP' }), deps);
  assert.equal(posted[0].body.payload.code, 'a&b<c');
});

test('a trigger that carries no code is ignored', async () => {
  const { posted, deps } = fakes();
  await handle(event('CustomEmailSender_AccountTakeOverNotification', MERCHANT), deps);
  assert.equal(posted.length, 0);
});

test('an unknown pool, a missing email or messaging refusing fails the request', async () => {
  await assert.rejects(handle(event('CustomEmailSender_Authentication', 'us-east-1_Other'), fakes().deps), /Unknown user pool/);
  await assert.rejects(handle({ ...event('CustomEmailSender_Authentication', MERCHANT), request: { type: 'x', code: 'ENCRYPTED', userAttributes: {} } }, fakes().deps), /without an email/);
  const refusing = fakes({ post: async () => ({ ok: false, status: 503, text: async () => 'down' }) });
  await assert.rejects(handle(event('CustomEmailSender_Authentication', MERCHANT), refusing.deps), /503/);
});
