import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { StripeWebhookService } from '../services/stripe-webhook.service';

@Controller('api/commerce/payments/stripe')
export class StripeWebhookController {
    constructor(private webhooks: StripeWebhookService) {}

    @Post('connect-webhook')
    @HttpCode(200)
    async connect(@Req() req: Request, @Headers('stripe-signature') signature: string | undefined) {
        await this.webhooks.connect(req.body, signature);
        return { received: true };
    }

    @Post('events')
    @HttpCode(200)
    async events(@Req() req: Request, @Headers('stripe-signature') signature: string | undefined) {
        await this.webhooks.events(req.body, signature);
        return { received: true };
    }
}
