import { createRemoteJWKSet, decodeJwt, errors, jwtVerify, type JWTPayload } from 'jose';

export type OidcAudience = 'MERCHANT' | 'SHOPPER';

export interface OidcTrustedIssuer {
    issuer: string;
    clientId: string;
}

export interface OidcAudienceConfig {
    audience: OidcAudience;
    issuer: string;
    clientId: string;
    scopes: string;
    logoutUrl?: string;
    additionalIssuers: OidcTrustedIssuer[];
    groupsClaim: string;
}

export interface OidcIdentity {
    issuer: string;
    subject: string;
    email: string;
    emailVerified: boolean;
    givenName: string;
    familyName: string;
    groups: string[];
}

export class OidcVerificationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'OidcVerificationError';
    }
}

export function oidcConfigFromEnv(audience: OidcAudience, env: NodeJS.ProcessEnv = process.env): OidcAudienceConfig {
    const issuer = env[`OIDC_${audience}_ISSUER`];
    const clientId = env[`OIDC_${audience}_CLIENT_ID`];
    if (!issuer || !clientId) {
        throw new Error(`OIDC_${audience}_ISSUER and OIDC_${audience}_CLIENT_ID must be set`);
    }
    return {
        audience,
        issuer,
        clientId,
        scopes: env[`OIDC_${audience}_SCOPES`] || 'openid email profile',
        logoutUrl: env[`OIDC_${audience}_LOGOUT_URL`] || undefined,
        additionalIssuers: parseTrustedIssuers(env[`OIDC_${audience}_ADDITIONAL_ISSUERS`]),
        groupsClaim: (audience === 'MERCHANT' && env.OIDC_MERCHANT_GROUPS_CLAIM) || 'cognito:groups',
    };
}

export function externalSubject(identity: Pick<OidcIdentity, 'issuer' | 'subject'>): string {
    return `${identity.issuer}#${identity.subject}`;
}

export function parseTrustedIssuers(value: string | undefined): OidcTrustedIssuer[] {
    if (!value) return [];
    return value
        .split(',')
        .map(entry => entry.trim())
        .filter(Boolean)
        .map(entry => {
            const separator = entry.lastIndexOf('=');
            if (separator <= 0) {
                throw new Error(`Additional OIDC issuers must be issuer=clientId pairs, got "${entry}"`);
            }
            return { issuer: entry.slice(0, separator), clientId: entry.slice(separator + 1) };
        });
}

export class OidcVerifier {
    private readonly trusted: Map<string, string>;
    private readonly keySets = new Map<string, Promise<ReturnType<typeof createRemoteJWKSet>>>();

    constructor(readonly config: OidcAudienceConfig) {
        this.trusted = new Map([
            [config.issuer, config.clientId],
            ...config.additionalIssuers.map(({ issuer, clientId }) => [issuer, clientId] as const),
        ]);
    }

    async verify(idToken: string): Promise<OidcIdentity> {
        let unverified: JWTPayload;
        try {
            unverified = decodeJwt(idToken);
        } catch {
            throw new OidcVerificationError('The sign-in token is malformed');
        }
        const issuer = String(unverified.iss ?? '');
        const clientId = this.trusted.get(issuer);
        if (!clientId) {
            throw new OidcVerificationError('The sign-in token comes from an untrusted issuer');
        }

        let payload: JWTPayload;
        try {
            ({ payload } = await jwtVerify(idToken, await this.keySet(issuer), {
                issuer,
                audience: clientId,
                clockTolerance: 30,
            }));
        } catch (error) {
            if (error instanceof errors.JWTExpired) {
                throw new OidcVerificationError('The sign-in token has expired');
            }
            if (error instanceof errors.JOSEError) {
                throw new OidcVerificationError(`The sign-in token is invalid (${error.code})`);
            }
            throw error;
        }

        if (!payload.sub) {
            throw new OidcVerificationError('The sign-in token has no subject');
        }
        if (payload.token_use !== undefined && payload.token_use !== 'id') {
            throw new OidcVerificationError('An ID token is required');
        }
        const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
        if (!email) {
            throw new OidcVerificationError('The sign-in token has no email address');
        }
        const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
        if (!emailVerified) {
            throw new OidcVerificationError('The email address has not been verified');
        }
        const groups = payload[this.config.groupsClaim];
        return {
            issuer,
            subject: payload.sub,
            email,
            emailVerified,
            givenName: typeof payload.given_name === 'string' ? payload.given_name : '',
            familyName: typeof payload.family_name === 'string' ? payload.family_name : '',
            groups: Array.isArray(groups) ? groups.map(String) : [],
        };
    }

    private keySet(issuer: string) {
        let keySet = this.keySets.get(issuer);
        if (!keySet) {
            keySet = discoverKeySet(issuer);
            keySet.catch(() => this.keySets.delete(issuer));
            this.keySets.set(issuer, keySet);
        }
        return keySet;
    }
}

async function discoverKeySet(issuer: string) {
    const response = await fetch(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
        throw new OidcVerificationError(`OIDC discovery failed for ${issuer} (${response.status})`);
    }
    const document = (await response.json()) as { issuer?: string; jwks_uri?: string };
    if (document.issuer !== issuer || !document.jwks_uri) {
        throw new OidcVerificationError(`OIDC discovery for ${issuer} returned a mismatched document`);
    }
    return createRemoteJWKSet(new URL(document.jwks_uri));
}
