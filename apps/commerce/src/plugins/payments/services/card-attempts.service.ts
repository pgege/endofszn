import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Logger } from '@vendure/core';
import Redis from 'ioredis';
import { createHash } from 'node:crypto';
import { logEvent } from '../../../logging';
import { redisConnection } from '../../../redis';
import { HumanCheckRouter } from '../human-check/router';

/** Declined cards allowed before the next step, within an hour. */
export const DECLINE_LIMITS = {
  /** On one payment; then the payment is cancelled, so its client secret can't be tried again. */
  payment: 3,
  /** On one order, across its payments; then a new payment needs a human check (or waits, with no provider). */
  order: 5,
  /** From one address, across orders; the same. */
  address: 10,
};
const WINDOW_SECONDS = 3600;
const KEY = 'endofszn:card-declines';

export type PaymentGate =
  | { open: true }
  | { open: false; humanCheck: { provider: string; siteKey: string } | null };

/**
 * Card testing protection: people trying stolen cards on a checkout, one after another. Declines are counted per
 * payment, order and shopper address (from Stripe's `payment_intent.payment_failed`, since a decline happens between
 * the shopper's browser and Stripe). Past the limits a new payment needs a human check from the configured provider,
 * or, with none, waits out the hour. Counts live in Redis for an hour; the address is kept only as a hash.
 *
 * If Redis can't be reached, payments go ahead (logged as an error): a shopper is never blocked by our own outage,
 * and Stripe's Radar still screens every card.
 */
@Injectable()
export class CardAttemptsService implements OnModuleDestroy {
  private readonly redis = new Redis({
    ...redisConnection,
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });

  constructor(private humanCheck: HumanCheckRouter) {}

  /** Remembers which address a payment was made from, so its declines count against that address too. */
  async madeFrom(intentId: string, address: string | undefined): Promise<void> {
    if (!address) return;
    await this.redis
      .set(`${KEY}:from:${intentId}`, hashOf(address), 'EX', 86_400)
      .catch((error) => this.unavailable(error));
  }

  /** A card was declined on a payment. True when that payment has had its last try and should be cancelled. */
  async declined(intentId: string, orderId: number): Promise<boolean> {
    try {
      const from = await this.redis.get(`${KEY}:from:${intentId}`);
      const keys = [
        `${KEY}:payment:${intentId}`,
        `${KEY}:order:${orderId}`,
        ...(from ? [`${KEY}:address:${from}`] : []),
      ];
      const multi = this.redis.multi();
      for (const key of keys) multi.incr(key).expire(key, WINDOW_SECONDS);
      const results = await multi.exec();
      return Number(results?.[0]?.[1] ?? 0) >= DECLINE_LIMITS.payment;
    } catch (error) {
      this.unavailable(error);
      return false;
    }
  }

  /**
   * Whether a new payment can be made for the order. Past the limits, a token from the human check opens it (and
   * starts the counts again); otherwise the storefront is told which check to show, or to wait when there's none.
   */
  async gate(
    orderId: number,
    address: string | undefined,
    token: string | null | undefined,
  ): Promise<PaymentGate> {
    const orderKey = `${KEY}:order:${orderId}`;
    const addressKey = address ? `${KEY}:address:${hashOf(address)}` : null;
    let counts: Array<string | null>;
    try {
      counts = await this.redis.mget(
        orderKey,
        ...(addressKey ? [addressKey] : []),
      );
    } catch (error) {
      this.unavailable(error);
      return { open: true };
    }
    if (
      Number(counts[0] ?? 0) < DECLINE_LIMITS.order &&
      Number(counts[1] ?? 0) < DECLINE_LIMITS.address
    ) {
      return { open: true };
    }
    logEvent(
      'card.declines.limit',
      `Order ${orderId} reached the declined-card limit (possible card testing)`,
      { order: orderId },
    );
    const provider = this.humanCheck.provider;
    if (!provider) {
      return { open: false, humanCheck: null };
    }
    if (token && (await provider.verify(token, address))) {
      await this.redis
        .del(orderKey, ...(addressKey ? [addressKey] : []))
        .catch((error) => this.unavailable(error));
      return { open: true };
    }
    return {
      open: false,
      humanCheck: { provider: provider.name, siteKey: provider.siteKey },
    };
  }

  private unavailable(error: unknown): void {
    Logger.error(
      `Card testing protection is unavailable (Redis), so card payments go ahead unchecked: ${String(error)}`,
      'Payments',
    );
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}

const hashOf = (address: string) =>
  createHash('sha256').update(address).digest('hex').slice(0, 32);
