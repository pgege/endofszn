import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { CommerceClient } from '../commerce/commerce.client';
import { HandoffService } from './handoff.service';
import { Audience, OidcVerifiers } from './oidc-verifiers';

const IS_PROD = process.env.APP_ENV === 'prod';

@Controller('api/auth')
export class AuthController {
  constructor(
    private verifiers: OidcVerifiers,
    private handoffs: HandoffService,
    private commerce: CommerceClient,
  ) {}

  @Get('config')
  config() {
    return this.verifiers.publicConfig();
  }

  @Post('handoff')
  @HttpCode(200)
  async handoff(
    @Body() body: { audience?: unknown; idToken?: unknown; returnUrl?: unknown },
    @Headers('origin') origin: string | undefined,
  ) {
    if (origin !== this.verifiers.accountsOrigin) {
      throw new ForbiddenException('Sign-in hand-offs start on the accounts host');
    }
    const audience = this.verifiers.audience(body?.audience);
    await this.verifiers.verify(audience, body?.idToken);
    const target = await this.validatedReturn(audience, body?.returnUrl);
    const code = await this.handoffs.create(audience, target.origin, body.idToken as string);
    const completePath = audience === 'merchant' ? '/dashboard/auth/complete' : '/auth/complete';
    const params = new URLSearchParams({ code, return: `${target.pathname}${target.search}${target.hash}` });
    return { redirectUrl: `${target.origin}${completePath}?${params}` };
  }

  @Post('handoff/redeem')
  @HttpCode(200)
  async redeem(@Body() body: { code?: unknown }, @Headers('origin') origin: string | undefined) {
    const handoff = await this.handoffs.redeem(body?.code, origin);
    if (!handoff) {
      throw new UnauthorizedException('This sign-in link has expired or was already used');
    }
    return handoff;
  }

  private async validatedReturn(audience: Audience, returnUrl: unknown): Promise<URL> {
    let url: URL;
    try {
      url = new URL(String(returnUrl));
    } catch {
      throw new BadRequestException('The return address is not a valid URL');
    }
    const allowedProtocol = url.protocol === 'https:' || (!IS_PROD && url.protocol === 'http:');
    if (!allowedProtocol || url.username || url.password) {
      throw new BadRequestException('This return address is not allowed');
    }
    if (audience === 'merchant') {
      if (url.origin !== this.verifiers.adminOrigin) {
        throw new BadRequestException('Merchants return to the dashboard only');
      }
      return url;
    }
    const store = await this.commerce.storefront({ host: url.host }).catch(() => null);
    if (!store) {
      throw new BadRequestException('This return address is not a known store');
    }
    return url;
  }
}
