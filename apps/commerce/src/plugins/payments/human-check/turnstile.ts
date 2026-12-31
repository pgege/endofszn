import { Logger } from '@vendure/core';
import { HumanCheckProvider } from './human-check-provider';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Cloudflare Turnstile: `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. */
export class TurnstileProvider implements HumanCheckProvider {
  readonly name = 'turnstile';
  readonly siteKey: string;
  private readonly secret: string;

  constructor() {
    const siteKey = process.env.TURNSTILE_SITE_KEY;
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!siteKey || !secret) {
      throw new Error(
        'HUMAN_CHECK_PROVIDER is turnstile, but TURNSTILE_SITE_KEY or TURNSTILE_SECRET_KEY is missing',
      );
    }
    this.siteKey = siteKey;
    this.secret = secret;
  }

  async verify(
    token: string,
    remoteAddress: string | undefined,
  ): Promise<boolean> {
    const body = new URLSearchParams({
      secret: this.secret,
      response: token,
      ...(remoteAddress ? { remoteip: remoteAddress } : {}),
    });
    try {
      const res = await fetch(VERIFY_URL, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(10_000),
      });
      const result = (await res.json()) as {
        success?: boolean;
        'error-codes'?: string[];
      };
      if (!result.success) {
        Logger.warn(
          `Turnstile refused a token: ${(result['error-codes'] ?? []).join(', ') || res.status}`,
          'HumanCheck',
        );
      }
      return result.success === true;
    } catch (error) {
      // Not reachable: not proven, so the shopper is asked again rather than let through.
      Logger.warn(
        `Turnstile could not be reached: ${String(error)}`,
        'HumanCheck',
      );
      return false;
    }
  }
}
