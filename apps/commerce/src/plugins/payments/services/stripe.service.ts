import { Injectable } from '@nestjs/common';
import { UserInputError } from '@vendure/core';
import Stripe from 'stripe';
import { IS_DEV } from '../../../environment';

export const STRIPE_API_VERSION = '2026-09-30.endive';
export const LOCAL_WEBHOOK_SECRET = 'whsec_endofszn_local_only';

@Injectable()
export class StripeService {
    private client: Stripe | undefined;
    private verifier: Stripe | undefined;

    configured(): boolean {
        return !!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_PUBLISHABLE_KEY;
    }

    publishableKey(): string | null {
        return this.configured() ? (process.env.STRIPE_PUBLISHABLE_KEY as string) : null;
    }

    api(): Stripe {
        if (!this.configured()) {
            throw new UserInputError("Card payments aren't set up on EndofSzn yet");
        }
        this.client ??= new Stripe(process.env.STRIPE_SECRET_KEY as string, {
            apiVersion: STRIPE_API_VERSION,
            maxNetworkRetries: 2,
            timeout: 20_000,
        });
        return this.client;
    }

    webhookSecret(kind: 'connect' | 'events'): string | undefined {
        const secret = kind === 'connect' ? process.env.STRIPE_CONNECT_WEBHOOK_SECRET : process.env.STRIPE_EVENTS_WEBHOOK_SECRET;
        return secret || (IS_DEV ? LOCAL_WEBHOOK_SECRET : undefined);
    }

    signatures(): Stripe {
        this.verifier ??= new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_signatures_only', { apiVersion: STRIPE_API_VERSION });
        return this.verifier;
    }
}

/** A failure to reach Stripe or a Stripe outage, where the same request (same idempotency key) can be sent again. */
export function isRetryable(error: unknown): boolean {
    const type = (error as { type?: string })?.type;
    const status = (error as { statusCode?: number })?.statusCode ?? 0;
    return type === 'StripeConnectionError' || type === 'StripeAPIError' || status >= 500 || status === 429;
}

export function stripeMessage(error: unknown): string {
    const message = (error as { message?: string })?.message;
    return message ? `Stripe: ${message}` : 'Stripe could not be reached';
}
