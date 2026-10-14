import { Body, Controller, ForbiddenException, Headers, HttpException, HttpStatus, Ip, Post } from '@nestjs/common';
import { externalSubject } from '@endofszn/service-kit';
import { CommerceClient } from '../commerce/commerce.client';
import { OidcVerifiers } from './oidc-verifiers';
import { RateLimiter } from './rate-limiter';

@Controller('api/merchants')
export class MerchantsController {
  private readonly limiter = new RateLimiter(5, 10 * 60_000);

  constructor(
    private verifiers: OidcVerifiers,
    private commerce: CommerceClient,
  ) {}

  @Post()
  async create(
    @Body() body: { idToken?: unknown; storeName?: unknown; locale?: unknown },
    @Headers('origin') origin: string | undefined,
    @Ip() ip: string,
  ) {
    if (origin !== this.verifiers.adminOrigin) {
      throw new ForbiddenException('Stores are created from the dashboard');
    }
    if (!this.limiter.allow(ip)) {
      throw new HttpException('Too many stores created from this address. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const identity = await this.verifiers.verify('merchant', body?.idToken);
    return this.commerce.provisionMerchant({
      storeName: body?.storeName,
      locale: body?.locale,
      admin: {
        emailAddress: identity.email,
        firstName: identity.givenName,
        lastName: identity.familyName,
        externalIdentifier: externalSubject(identity),
      },
    });
  }
}
