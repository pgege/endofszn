import { buildClient, CommitmentPolicy, KmsKeyringNode } from '@aws-crypto/client-node';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

/**
 * Cognito's custom email sender. Cognito no longer emails anyone itself: for every code it would send (sign-up,
 * sign-in, password reset, email change, a new account's first sign-in) it calls this function with the code
 * encrypted under our KMS key. The function decrypts it and hands it to the messaging service as an `auth.code`
 * event, which sends it in EndofSzn's brand (merchants) or a store's (shoppers, when the web app names an existing store).
 * The code is never logged.
 */

export interface CustomEmailSenderEvent {
  triggerSource: string;
  userPoolId: string;
  userName: string;
  request: {
    type: string;
    code?: string | null;
    clientMetadata?: Record<string, string> | null;
    userAttributes: Record<string, string>;
  };
}

const TRIGGERS: Record<string, 'sign-up' | 'sign-in' | 'forgot-password' | 'verify-email' | 'admin-created'> = {
  CustomEmailSender_SignUp: 'sign-up',
  CustomEmailSender_ResendCode: 'sign-up',
  CustomEmailSender_Authentication: 'sign-in',
  CustomEmailSender_ForgotPassword: 'forgot-password',
  CustomEmailSender_UpdateUserAttribute: 'verify-email',
  CustomEmailSender_VerifyUserAttribute: 'verify-email',
  CustomEmailSender_AdminCreateUser: 'admin-created',
};

/** What a store's code looks like (anything else in the client metadata is ignored). */
const STORE_CODE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The user pool id at the end of a Cognito issuer address. */
const poolIdOf = (issuer: string | undefined) => issuer?.split('/').pop() ?? '';

/** Cognito HTML-escapes temporary passwords; the email shows them as typed. */
const unescape = (value: string) =>
  value.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_match, entity: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" })[entity] ?? _match);

export interface Dependencies {
  decrypt: (ciphertext: string) => Promise<string>;
  internalKey: () => Promise<string>;
  post: (url: string, init: { headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;
  env: Record<string, string | undefined>;
  now: () => Date;
}

/** Handles one event; separated from the AWS clients so tests can run it with fakes. */
export async function handle(event: CustomEmailSenderEvent, deps: Dependencies): Promise<void> {
  const trigger = TRIGGERS[event.triggerSource];
  if (!trigger) {
    console.log(JSON.stringify({ level: 'info', message: `Ignored ${event.triggerSource}: not a code email` }));
    return;
  }
  if (!event.request.code) throw new Error(`${event.triggerSource} came without a code`);
  const pool = event.userPoolId === poolIdOf(deps.env.SHOPPER_ISSUER) ? 'shopper' : event.userPoolId === poolIdOf(deps.env.MERCHANT_ISSUER) ? 'merchant' : null;
  if (!pool) throw new Error(`Unknown user pool ${event.userPoolId}`);
  const email = event.request.userAttributes.email;
  if (!email) throw new Error(`${event.triggerSource} came without an email address`);
  const code = unescape(await deps.decrypt(event.request.code));
  // Anyone calling Cognito can put a store in the client metadata, so it only chooses the brand a shopper's code wears
  // (messaging uses it only if that store exists). The event itself is always the platform's (store: null): a code is
  // never filed under a store, where its team could read it.
  const named = event.request.clientMetadata?.store;
  const brandStore = pool === 'shopper' && typeof named === 'string' && STORE_CODE.test(named) ? named : null;
  const body = {
    id: `cognito:${event.userPoolId}:${event.userName}:${trigger}:${deps.now().getTime()}`,
    type: 'auth.code',
    store: null,
    occurredAt: deps.now().toISOString(),
    actor: { kind: 'system', userId: null, name: null },
    subject: null,
    payload: { pool, trigger, email, name: event.request.userAttributes.given_name ?? null, code, brandStore },
  };
  const response = await deps.post(`${deps.env.MESSAGING_URL}/internal/events`, {
    headers: { 'content-type': 'application/json', 'x-internal-key': await deps.internalKey() },
    body: JSON.stringify(body),
  });
  // Messaging refusing or missing makes Cognito fail the request, so the person sees "try again" instead of waiting
  // for an email that will never come.
  if (!response.ok) throw new Error(`Messaging didn't take the ${trigger} code email (${response.status}): ${(await response.text()).slice(0, 200)}`);
}

let key: string | null = null;
const secrets = new SecretsManagerClient({});
const { decrypt } = buildClient(CommitmentPolicy.REQUIRE_ENCRYPT_ALLOW_DECRYPT);

const live: Dependencies = {
  decrypt: async ciphertext => {
    const keyring = new KmsKeyringNode({ keyIds: [process.env.KMS_KEY_ARN!] });
    const { plaintext } = await decrypt(keyring, Buffer.from(ciphertext, 'base64'));
    return plaintext.toString('utf8');
  },
  internalKey: async () => {
    key ??= (await secrets.send(new GetSecretValueCommand({ SecretId: process.env.INTERNAL_KEY_SECRET_ARN }))).SecretString ?? '';
    return key;
  },
  post: (url, init) => fetch(url, { method: 'POST', ...init, signal: AbortSignal.timeout(4000) }),
  env: process.env,
  now: () => new Date(),
};

export const handler = (event: CustomEmailSenderEvent) => handle(event, live);
