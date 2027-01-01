import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';

export const DEVICES = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 },
};

async function open(browser, url, device) {
  const context = await browser.newContext({ ...DEVICES[device], locale: 'en-US' });
  await context.addInitScript(() => localStorage.setItem('endofszn:analytics-consent', JSON.stringify({ choice: 'declined', at: Date.now() })));
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return { page, close: () => context.close() };
}

const hueOf = css => {
  const oklch = css.match(/oklch\(\s*[\d.]+%?\s+[\d.]+\s+([\d.]+)/);
  if (oklch) return Number(oklch[1]);
  return null;
};

export async function assert(browser, base, assertion, context) {
  if (assertion.kind === 'changed-only') {
    const extra = context.changedFiles.filter(file => !assertion.files.includes(file));
    return { ok: extra.length === 0, detail: extra.length ? `also changed ${extra.join(', ')}` : undefined };
  }
  // At least `count` open change requests, and none left without work (an empty draft the person would have to clean up).
  if (assertion.kind === 'open-drafts') {
    const empty = context.drafts.filter(draft => draft.changed === false);
    const ok = context.drafts.length >= assertion.count && empty.length === 0;
    return { ok, detail: `${context.drafts.length} open${empty.length ? `, empty: ${empty.map(draft => `cr/${draft.number}`).join(', ')}` : ''}` };
  }
  const { page, close } = await open(browser, `${base}${assertion.path}`, assertion.device ?? 'phone');
  try {
    switch (assertion.kind) {
      case 'heading': {
        const count = await page.getByRole('heading', { level: assertion.level }).count();
        return { ok: count >= 1, detail: `${count} h${assertion.level}` };
      }
      case 'min-links': {
        const count = await page.evaluate(to => [...document.querySelectorAll('a[href]')].filter(anchor => anchor.getAttribute('href').replace(/^\/api\/agent\/workspace\/previews\/[^/]+\/[^/]+\/[^/]+/, '').startsWith(to)).length, assertion.to);
        return { ok: count >= assertion.count, detail: `${count} links to ${assertion.to}` };
      }
      case 'no-sideways-scroll': {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        return { ok: overflow <= 1, detail: overflow > 1 ? `${overflow}px too wide` : undefined };
      }
      case 'css-var-hue': {
        const value = await page.evaluate(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), assertion.name);
        const hue = hueOf(value);
        return { ok: hue !== null && hue >= assertion.between[0] && hue <= assertion.between[1], detail: `${assertion.name}: ${value}` };
      }
      case 'font-family': {
        const family = await page.evaluate(selector => (document.querySelector(selector) ? getComputedStyle(document.querySelector(selector)).fontFamily : ''), assertion.selector);
        return { ok: new RegExp(assertion.matches, 'i').test(family), detail: family };
      }
      case 'button': {
        const count = await page.getByRole('button', { name: new RegExp(assertion.name, 'i') }).count();
        return { ok: count >= 1, detail: `${count} buttons` };
      }
      case 'text': {
        const visible = await page.getByText(new RegExp(assertion.matches, 'i')).first().isVisible().catch(() => false);
        return { ok: visible, detail: visible ? undefined : `no visible text matching ${assertion.matches}` };
      }
      case 'opens': {
        const trigger = page.getByRole('button', { name: new RegExp(assertion.name, 'i') }).or(page.getByRole('link', { name: new RegExp(assertion.name, 'i') })).first();
        if (!(await trigger.count())) return { ok: false, detail: `nothing called "${assertion.name}"` };
        await trigger.click({ timeout: 5000 }).catch(() => undefined);
        const dialog = page.getByRole('dialog').first();
        const opened = await dialog.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);
        const shows = opened && (await dialog.locator(assertion.shows).count()) > 0;
        return { ok: opened && shows, detail: opened ? (shows ? undefined : `the dialog has no ${assertion.shows}`) : 'no dialog opened' };
      }
      case 'paragraphs': {
        const count = await page.locator('main p').evaluateAll(elements => elements.filter(element => (element.textContent ?? '').trim().split(/\s+/).length >= 8).length);
        return { ok: count >= assertion.count, detail: `${count} paragraphs` };
      }
      default:
        return { ok: false, detail: `unknown assertion ${assertion.kind}` };
    }
  } finally {
    await close();
  }
}

export async function screenshots(browser, base, pages) {
  const shots = [];
  for (const path of pages) {
    for (const device of ['phone', 'desktop']) {
      const { page, close } = await open(browser, `${base}${path}`, device);
      try {
        const height = Math.min(await page.evaluate(() => document.documentElement.scrollHeight), device === 'phone' ? 2400 : 2000);
        const width = await page.evaluate(() => innerWidth);
        shots.push({ path, device, jpeg: await page.screenshot({ type: 'jpeg', quality: 60, clip: { x: 0, y: 0, width, height } }) });
      } finally {
        await close();
      }
    }
  }
  return shots;
}

const RUBRIC = `You grade storefront designs built by an AI assistant, as an experienced ecommerce art director would.
You see screenshots of the same pages on a phone and on a desktop, the brief and the store.
Score each criterion from 1 (poor) to 5 (excellent):
- hierarchy: is it obvious what matters first, with a clear path to products?
- spacing: consistent, comfortable rhythm; nothing cramped or empty for no reason.
- typography: fitting faces, sizes and line lengths; readable.
- colour: a coherent palette with readable contrast.
- brandFit: does it fit the store and the brief?
- phones: does the phone layout work on its own terms (not a squeezed desktop)?
Answer with JSON only: {"scores": {"hierarchy": n, "spacing": n, "typography": n, "colour": n, "brandFit": n, "phones": n}, "notes": "two sentences"}`;

export async function rubric(model, task, store, shots) {
  const client = new BedrockRuntimeClient({ region: process.env.BEDROCK_REGION ?? process.env.AWS_REGION ?? 'us-east-1' });
  const content = [
    { text: `${RUBRIC}\n\nStore: ${store.name}\nBrief: ${task.brief}\nScreenshots, in order: ${shots.map(shot => `${shot.path} on a ${shot.device}`).join('; ')}` },
    ...shots.slice(0, 6).map(shot => ({ image: { format: 'jpeg', source: { bytes: new Uint8Array(shot.jpeg) } } })),
  ];
  const response = await client.send(new ConverseCommand({ modelId: model, messages: [{ role: 'user', content }], inferenceConfig: { maxTokens: 600 } }));
  const text = response.output?.message?.content?.map(part => part.text ?? '').join('') ?? '';
  const parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const values = Object.values(parsed.scores ?? {}).map(Number).filter(Number.isFinite);
  return { scores: parsed.scores, notes: parsed.notes ?? '', mean: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null, usage: response.usage ?? null };
}
