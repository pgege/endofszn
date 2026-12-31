import { Body, Controller, HttpCode, NotAcceptableException, NotFoundException, Param, Post } from '@nestjs/common';
import { DomainsService } from '../domains/domains.service';
import { ProviderError } from '../providers/email-provider';
import { WebhooksService } from './webhooks.service';

/**
 * The provider's callbacks: public (the load balancer lets this path in) because the provider calls it from the
 * internet, and trusted only after the provider's signature checks out. A refused signature answers 406, which tells
 * Mailgun not to retry.
 */
@Controller('api/messaging/providers')
export class WebhooksController {
  constructor(
    private webhooks: WebhooksService,
    private domains: DomainsService,
  ) {}

  @Post(':provider/events')
  @HttpCode(200)
  async receive(@Param('provider') provider: string, @Body() body: unknown) {
    if (provider !== this.domains.provider.name) throw new NotFoundException();
    try {
      const fresh = await this.webhooks.receive(body);
      return { ok: true, repeat: !fresh };
    } catch (error) {
      if (error instanceof ProviderError && error.kind === 'refused') throw new NotAcceptableException(error.message);
      throw error;
    }
  }
}
