import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import kit from '../dist/index.js';

const { OidcVerifier, OidcVerificationError, parseTrustedIssuers } = kit;

async function startIssuer({ trailingSlash = false } = {}) {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const publicJwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
    const server = createServer((req, res) => {
        const base = `http://localhost:${server.address().port}`;
        const issuer = trailingSlash ? `${base}/` : base;
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url === '/.well-known/openid-configuration') {
            res.end(JSON.stringify({ issuer, jwks_uri: `${base}/jwks.json` }));
        } else {
            res.end(JSON.stringify({ keys: [publicJwk] }));
        }
    });
    await new Promise(resolve => server.listen(0, resolve));
    const issuer = `http://localhost:${server.address().port}${trailingSlash ? '/' : ''}`;
    const mint = (claims = {}, { audience = 'client-a', expiresIn = '5m', issuerOverride } = {}) =>
        new SignJWT({ email: 'Merchant@Example.com', email_verified: true, given_name: 'Ada', token_use: 'id', ...claims })
            .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
            .setIssuer(issuerOverride ?? issuer)
            .setAudience(audience)
            .setSubject('sub-1')
            .setIssuedAt()
            .setExpirationTime(expiresIn)
            .sign(privateKey);
    return { server, issuer, mint };
}

describe('OidcVerifier', () => {
    let primary;
    let secondary;
    let verifier;

    before(async () => {
        primary = await startIssuer();
        secondary = await startIssuer();
        verifier = new OidcVerifier({
            audience: 'MERCHANT',
            issuer: primary.issuer,
            clientId: 'client-a',
            scopes: 'openid email profile',
            additionalIssuers: [{ issuer: secondary.issuer, clientId: 'client-b' }],
            groupsClaim: 'cognito:groups',
        });
    });

    after(() => {
        primary.server.close();
        secondary.server.close();
    });

    it('accepts a valid ID token and normalizes the identity', async () => {
        const identity = await verifier.verify(await primary.mint({ 'cognito:groups': ['platform-admins'] }));
        assert.equal(identity.issuer, primary.issuer);
        assert.equal(identity.subject, 'sub-1');
        assert.equal(identity.email, 'merchant@example.com');
        assert.equal(identity.givenName, 'Ada');
        assert.deepEqual(identity.groups, ['platform-admins']);
    });

    it('accepts a token from an additional trusted issuer with its own client ID', async () => {
        const identity = await verifier.verify(await secondary.mint({}, { audience: 'client-b' }));
        assert.equal(identity.issuer, secondary.issuer);
    });

    it('accepts an issuer identifier that ends with a slash', async () => {
        const slashed = await startIssuer({ trailingSlash: true });
        try {
            const slashVerifier = new OidcVerifier({ ...verifier.config, issuer: slashed.issuer, additionalIssuers: [] });
            const identity = await slashVerifier.verify(await slashed.mint());
            assert.equal(identity.issuer, slashed.issuer);
        } finally {
            slashed.server.close();
        }
    });

    it('rejects a wrong audience', async () => {
        await assert.rejects(verifier.verify(await primary.mint({}, { audience: 'someone-else' })), OidcVerificationError);
    });

    it('rejects an expired token', async () => {
        const expiresIn = Math.floor(Date.now() / 1000) - 120;
        await assert.rejects(verifier.verify(await primary.mint({}, { expiresIn })), /expired/);
    });

    it('rejects an unverified email', async () => {
        await assert.rejects(verifier.verify(await primary.mint({ email_verified: false })), /not been verified/);
    });

    it('rejects an untrusted issuer', async () => {
        await assert.rejects(
            verifier.verify(await primary.mint({}, { issuerOverride: 'http://localhost:1/evil' })),
            /untrusted issuer/,
        );
    });

    it('rejects access tokens', async () => {
        await assert.rejects(verifier.verify(await primary.mint({ token_use: 'access' })), /ID token is required/);
    });

    it('rejects a token signed by another issuer key', async () => {
        const forged = await secondary.mint({}, { issuerOverride: primary.issuer });
        await assert.rejects(verifier.verify(forged), OidcVerificationError);
    });

    it('rejects a malformed token', async () => {
        await assert.rejects(verifier.verify('not-a-token'), /malformed/);
    });
});

describe('parseTrustedIssuers', () => {
    it('parses issuer=clientId pairs', () => {
        assert.deepEqual(parseTrustedIssuers('http://localhost:8092/=a, https://x.example/realms/r=b'), [
            { issuer: 'http://localhost:8092/', clientId: 'a' },
            { issuer: 'https://x.example/realms/r', clientId: 'b' },
        ]);
    });

    it('rejects entries without a client ID', () => {
        assert.throws(() => parseTrustedIssuers('http://localhost:8092'));
    });
});
