import { Injectable } from '@nestjs/common';
import { HumanCheckProvider } from './human-check-provider';
import { TurnstileProvider } from './turnstile';

export const HUMAN_CHECK_PROVIDERS: Record<string, () => HumanCheckProvider> = {
  turnstile: () => new TurnstileProvider(),
};

/**
 * The human check provider `HUMAN_CHECK_PROVIDER` names, or none (the default). Made when commerce starts, so a
 * provider that's named but not configured stops commerce instead of failing shoppers later.
 */
@Injectable()
export class HumanCheckRouter {
  readonly provider: HumanCheckProvider | undefined;

  constructor() {
    const name = (process.env.HUMAN_CHECK_PROVIDER || 'none').trim();
    if (name === 'none') {
      this.provider = undefined;
      return;
    }
    const make = HUMAN_CHECK_PROVIDERS[name];
    if (!make) {
      throw new Error(
        `Unknown HUMAN_CHECK_PROVIDER "${name}"; known: none, ${Object.keys(HUMAN_CHECK_PROVIDERS).join(', ')}`,
      );
    }
    this.provider = make();
  }
}
