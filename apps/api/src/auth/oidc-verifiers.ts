import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import {
  OidcAudienceConfig,
  OidcIdentity,
  OidcVerificationError,
  OidcVerifier,
  oidcConfigFromEnv,
} from '@endofszn/service-kit';

export type Audience = 'merchant' | 'shopper';

const trimOrigin = (value: string) => new URL(value).origin;

@Injectable()
export class OidcVerifiers {
  readonly accountsOrigin = trimOrigin(process.env.ACCOUNTS_ORIGIN ?? 'http://localhost:4200');
  readonly adminOrigin = trimOrigin(process.env.ADMIN_ORIGIN ?? 'http://admin.localhost:4200');
  readonly checkoutOrigin = trimOrigin(process.env.CHECKOUT_ORIGIN ?? 'http://checkout.localhost:4200');
  private readonly verifiers: Record<Audience, OidcVerifier> = {
    merchant: new OidcVerifier(oidcConfigFromEnv('MERCHANT')),
    shopper: new OidcVerifier(oidcConfigFromEnv('SHOPPER')),
  };

  publicConfig() {
    const describe = ({ issuer, clientId, scopes, logoutUrl }: OidcAudienceConfig) => ({
      issuer,
      clientId,
      scopes,
      logoutUrl: logoutUrl ?? null,
    });
    return {
      accountsOrigin: this.accountsOrigin,
      adminOrigin: this.adminOrigin,
      checkoutOrigin: this.checkoutOrigin,
      audiences: {
        merchant: describe(this.verifiers.merchant.config),
        shopper: describe(this.verifiers.shopper.config),
      },
    };
  }

  audience(value: unknown): Audience {
    if (value !== 'merchant' && value !== 'shopper') {
      throw new BadRequestException('The audience must be merchant or shopper');
    }
    return value;
  }

  async verify(audience: Audience, idToken: unknown): Promise<OidcIdentity> {
    if (typeof idToken !== 'string' || !idToken) {
      throw new BadRequestException('An ID token is required');
    }
    try {
      return await this.verifiers[audience].verify(idToken);
    } catch (error) {
      if (error instanceof OidcVerificationError) {
        throw new UnauthorizedException(error.message);
      }
      throw error;
    }
  }
}
