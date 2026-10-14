import { OidcIdentity, OidcVerificationError, OidcVerifier } from '@endofszn/service-kit';
import { ExternalAuthenticationMethod, RequestContext, TransactionalConnection, User } from '@vendure/core';
import gql from 'graphql-tag';

export const OIDC_STRATEGY_NAME = 'oidc';
export const NO_STORE_YET = 'NO_STORE_YET';

export interface OidcAuthData {
    idToken: string;
}

export const oidcAuthInput = gql`
    input OidcAuthInput {
        idToken: String!
    }
`;

export async function verifyOidcToken(verifier: OidcVerifier, idToken: string): Promise<OidcIdentity | string> {
    try {
        return await verifier.verify(idToken);
    } catch (error) {
        if (error instanceof OidcVerificationError) {
            return error.message;
        }
        throw error;
    }
}

export async function linkExternalIdentity(
    ctx: RequestContext,
    connection: TransactionalConnection,
    user: User,
    externalIdentifier: string,
): Promise<void> {
    const method = await connection.getRepository(ctx, ExternalAuthenticationMethod).save(
        new ExternalAuthenticationMethod({ strategy: OIDC_STRATEGY_NAME, externalIdentifier, user }),
    );
    user.authenticationMethods = [...(user.authenticationMethods ?? []), method];
}
