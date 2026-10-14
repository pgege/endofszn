#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportJWK, generateKeyPair, importJWK, SignJWT } from 'jose';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const keyFile = join(root, '.dev', 'test-issuer-key.json');

export const TEST_ISSUER_PORT = Number(process.env.TEST_ISSUER_PORT ?? 8092);
export const TEST_ISSUER = `http://localhost:${TEST_ISSUER_PORT}`;
export const TEST_CLIENTS = { merchant: 'endofszn-test-merchant', shopper: 'endofszn-test-shopper' };

let keys;

async function signingKeys() {
    if (keys) return keys;
    if (existsSync(keyFile)) {
        const stored = JSON.parse(readFileSync(keyFile, 'utf8'));
        keys = { privateKey: await importJWK(stored.private, 'RS256'), publicJwk: stored.public };
        return keys;
    }
    const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
    const kid = randomUUID();
    const privateJwk = { ...(await exportJWK(privateKey)), kid, alg: 'RS256' };
    const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' };
    mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, JSON.stringify({ private: privateJwk, public: publicJwk }), { mode: 0o600 });
    keys = { privateKey, publicJwk };
    return keys;
}

export async function mintIdToken({
    audience = 'shopper',
    email,
    subject,
    givenName = 'Test',
    familyName = 'User',
    emailVerified = true,
    groups,
    expiresIn = '5m',
    clientId,
} = {}) {
    if (!email) throw new Error('mintIdToken needs an email');
    const { privateKey, publicJwk } = await signingKeys();
    const claims = { email, email_verified: emailVerified, given_name: givenName, family_name: familyName, token_use: 'id' };
    if (groups?.length) claims['cognito:groups'] = groups;
    return new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: publicJwk.kid })
        .setIssuer(TEST_ISSUER)
        .setAudience(clientId ?? TEST_CLIENTS[audience])
        .setSubject(subject ?? `test|${email}`)
        .setIssuedAt()
        .setExpirationTime(expiresIn)
        .sign(privateKey);
}

export async function startTestIssuer(port = TEST_ISSUER_PORT) {
    const { publicJwk } = await signingKeys();
    const issuer = `http://localhost:${port}`;
    const server = createServer((req, res) => {
        const send = (body, status = 200) => {
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        if (req.url === '/.well-known/openid-configuration') {
            return send({
                issuer,
                jwks_uri: `${issuer}/jwks.json`,
                authorization_endpoint: `${issuer}/authorize`,
                token_endpoint: `${issuer}/token`,
                response_types_supported: ['code'],
                subject_types_supported: ['public'],
                id_token_signing_alg_values_supported: ['RS256'],
            });
        }
        if (req.url === '/jwks.json') return send({ keys: [publicJwk] });
        if (req.method === 'POST' && req.url === '/mint') {
            let body = '';
            req.on('data', chunk => (body += chunk));
            req.on('end', () => {
                Promise.resolve()
                    .then(() => mintIdToken(JSON.parse(body || '{}')))
                    .then(idToken => send({ id_token: idToken }))
                    .catch(error => send({ error: error.message }, 400));
            });
            return;
        }
        res.writeHead(404).end();
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
    });
    return server;
}

export async function ensureTestIssuer() {
    try {
        const res = await fetch(`${TEST_ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(1000) });
        if (res.ok) return null;
    } catch {}
    const server = await startTestIssuer();
    server.unref();
    return server;
}

export async function signInWithTestIssuer({
    api = 'shop-api',
    channelToken,
    base = process.env.COMMERCE_URL ?? 'http://localhost:3101',
    ...claims
}) {
    await ensureTestIssuer();
    const idToken = await mintIdToken({ audience: api === 'admin-api' ? 'merchant' : 'shopper', ...claims });
    const res = await fetch(`${base}/${api}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(channelToken ? { 'vendure-token': channelToken } : {}) },
        body: JSON.stringify({
            query: `mutation($idToken: String!) { authenticate(input: { oidc: { idToken: $idToken } }) {
                __typename
                ... on CurrentUser { id identifier channels { code permissions } }
                ... on InvalidCredentialsError { authenticationError }
            } }`,
            variables: { idToken },
        }),
    });
    const body = await res.json();
    return { token: res.headers.get('vendure-auth-token'), result: body.data?.authenticate, errors: body.errors };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    await startTestIssuer();
    console.log(`test issuer on ${TEST_ISSUER}`);
}
