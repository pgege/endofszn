import { Injectable } from '@nestjs/common';
import type { Page } from 'playwright-core';
import { CheckPack, type CheckOutcome, settleNetwork } from '@pgege/kaboo-studio';

@Injectable()
export class KitChecks extends CheckPack {
  async run(page: Page, url: string): Promise<CheckOutcome[]> {
    const checks: CheckOutcome[] = [];
    await page.context().clearCookies();
    await page.goto(url, { waitUntil: 'load' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await settleNetwork(page);
    const allow = page.getByRole('button', { name: /^(allow|accept)/i }).first();
    const decline = page.getByRole('button', { name: /^(decline|reject)/i }).first();
    // Health (kaboo-studio 0.2.6+) runs the pack on the preview, where the kit never asks for consent
    // because preview visits aren't counted; the built pages the version checks visit do ask.
    const preview = /^\/d\/[^/]+\/[^/]+\//.test(new URL(url).pathname);
    const banner = !preview && (await allow.count()) > 0 && (await decline.count()) > 0;
    if (preview) {
      checks.push({ check: 'previews never ask for consent', ok: true });
    } else if (banner) {
      const [a, d] = [await allow.boundingBox(), await decline.boundingBox()];
      const equal = Boolean(a && d && Math.abs(a.height - d.height) <= 2 && Math.min(a.width, d.width) / Math.max(a.width, d.width) >= 0.75);
      checks.push({ check: 'the consent choice offers Allow and Decline with equal weight', ok: equal, ...(equal ? {} : { detail: 'the two buttons differ in size' }) });
      await decline.click().catch(() => undefined);
    } else {
      checks.push({ check: 'the consent choice offers Allow and Decline with equal weight', ok: false, detail: 'no consent banner with Allow and Decline appeared for a new visitor' });
    }
    // kaboo-studio 0.2.2+ runs the pack on every prerendered page (up to eight); the cart contract
    // belongs to product pages, so other pages only answer for consent.
    if (!/\/products\/[^/]+\/?$/.test(new URL(url).pathname)) return checks;
    const cartButton = page.getByRole('button', { name: /^cart/i }).first();
    const before = (await cartButton.getAttribute('aria-label').catch(() => null)) ?? (await cartButton.textContent().catch(() => null));
    const add = page.getByRole('button', { name: /add to (cart|bag)/i }).first();
    if (!(await add.count())) {
      checks.push({ check: 'adding to the cart works', ok: false, detail: 'there is no Add to cart button on the product page' });
      return checks;
    }
    await add.click({ timeout: 5000 }).catch(() => undefined);
    const added = await page
      .waitForFunction(
        previous => {
          const button = [...document.querySelectorAll('button')].find(candidate => /^cart/i.test(candidate.getAttribute('aria-label') ?? candidate.textContent ?? ''));
          const label = button?.getAttribute('aria-label') ?? button?.textContent ?? '';
          return (label && label !== previous && /[1-9]/.test(label)) || Boolean(document.querySelector('dialog[open], [role="dialog"]'));
        },
        before,
        { timeout: 8000 },
      )
      .then(() => true)
      .catch(() => false);
    checks.push({ check: 'adding to the cart works', ok: added, ...(added ? {} : { detail: 'the cart did not change after Add to cart' }) });
    const checkout = page.getByRole('button', { name: /checkout/i }).or(page.getByRole('link', { name: /checkout/i }));
    const offered = added && (await checkout.count()) > 0;
    checks.push({ check: 'checkout is offered once something is in the cart', ok: offered, ...(offered ? {} : { detail: 'no Checkout button or link appeared' }) });
    return checks;
  }
}
