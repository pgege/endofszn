import { BadRequestException, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { logEvent } from '../../../logging';
import { StripeWebhookService } from '../services/stripe-webhook.service';

@Controller('api/commerce/payments/stripe')
export class StripeWebhookController {
    constructor(private webhooks: StripeWebhookService) {}

    @Post('connect-webhook')
    @HttpCode(200)
    async connect(@Req() req: Request, @Headers('stripe-signature') signature: string | undefined) {
        await reported('connect-webhook', () => this.webhooks.connect(req.body, signature));
        return { received: true };
    }

    @Post('events')
    @HttpCode(200)
    async events(@Req() req: Request, @Headers('stripe-signature') signature: string | undefined) {
        await reported('events', () => this.webhooks.events(req.body, signature));
        return { received: true };
    }
}

/**
 * Every webhook Stripe couldn't deliver is a named event, so an alarm can say when payments stop arriving:
 * `stripe.webhook.rejected` (a signature that doesn't match: the secret is wrong) or `stripe.webhook.failed` (commerce
 * couldn't handle it; Stripe sends it again). Stripe retries either for three days, then turns the destination off.
 */
async function reported(route: string, work: () => Promise<void>): Promise<void> {
    try {
        await work();
    } catch (error) {
        const rejected = error instanceof BadRequestException;
        logEvent(rejected ? 'stripe.webhook.rejected' : 'stripe.webhook.failed', `Stripe webhook ${route} ${rejected ? 'refused' : 'failed'}: ${String((error as Error).message ?? error)}`, { route });
        throw error;
    }
}
