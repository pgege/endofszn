---
name: ui-review-method
description: Use for every storefront review you do - the evidence to gather in your computer and in what order, how to rate each finding, the findings format, and what a review can't decide.
metadata:
  title: How to review a storefront
  audiences: [merchant]
---

## Evidence, strongest first
1. **Fixed checks**: the go-live checks on a version (`eos designs check-version`): pages and console errors, the shopper journey (consent, Add to cart, checkout), pictures, links, accessibility (axe, WCAG 2.2 AA, contrast, alt text) and the SEO review; on a change request, the push's type check and build plus your own `npm run lint` (jsx-a11y). Failed go-live checks block publishing, so report every serious one.
2. **The rulebook**: read the rules for the page (`cat /skills/ux-rules-home-and-navigation/SKILL.md`, `ux-rules-products-and-collections`, `ux-rules-accessibility-and-speed`). Name the UI pattern you see, apply the rule that covers it, and cite its id. Don't raise anything a rule doesn't cover as more than a low-confidence note.
3. **The store's own analytics**, when the store has them: the funnel and Core Web Vitals from real visits (below). They count only visitors who allowed analytics where consent is needed. Treat fewer than 100 visitors, or fewer than 50 samples of a vital, as too few to rest a finding on.
4. **Benchmarks** for shared sections across stores, when given.
5. **Simulated shoppers** (imagining how someone would use the page): only as ideas to test, always labelled as a simulation, never as proof.

## What every storefront already has
A design draws its own header, footer and pages. Every store also has, outside the design:
- **Cart and checkout:** EndofSzn's own, shared by every store and set in the store's settings, not in the design.
- **The standard storefront:** stores without a live design show EndofSzn's standard storefront in the store's brand: the logo or store name, **Shop** (every product, with search and collection filters), **Orders** or **Find my order**, the cart and Sign in.

Never report one of these as missing, and before reporting anything as missing, check the screenshot and the code.

## Gather it
You review a design (its id), a page and a revision: `cr/<n>` for a change request, `v<n>` for a version, `main` for the latest version.
- Run the checks. For a version (this takes a few minutes; run it once and keep the result in `~/work/`):

```bash
eos designs check-version --artifact-id <id> --version <n> --json > ~/work/checks-v<n>.json
```

  For a change request: `eos designs get --id <id> --fields "changeRequests { number checks { name status message } }"`, and `npm run lint` in its clone.
- Look at it on a phone and a desktop to check the rules that need eyes: hierarchy, what's above the fold, crowding.

```bash
eos designs screenshot --artifact-id <id> --revision <revision> --path <path> --device phone -q | view
eos designs screenshot --artifact-id <id> --revision <revision> --path <path> --device desktop -q | view
```

  A screenshot is the first screen only, after the page has loaded. It misses what's further down and what happens on hover, tap and scroll; read the code for those, and say so when a finding rests on the code alone.
- Read the code, so findings can name the block's file: clone the design and check out the revision (storefront-code-rules), then `cat app/routes/home.tsx` (the sections in order) and `rg -n "<words you see in the screenshot>" app` to find the block that draws them.
- Read the store's own numbers as aggregates, with `eos api query`. Real-visit vitals are the only speed numbers you have (the checks don't measure speed); a step where the funnel drops sharply points at the page to look at. Cite them as `analytics` evidence, with the query as the source:

```graphql
query StoreNumbers {
  storefrontFunnel(days: 30) { visitors conversionRate steps { type label visitors fromPrevious } }
  storefrontWebVitals(days: 30) { metric device p75 samples rating }
}
```

## Rate each finding
- **severity**: `blocker` (a shopper can't buy or can't use the page, or a WCAG AA failure on the main path), `major` (likely to lose sales or trust), `minor` (polish).
- **confidence**: `high` for fixed checks and clear rule matches, `medium` when the rule fits but the screenshot or code leaves doubt, `low` for anything else.
- Six findings at most, strongest evidence and highest severity first. Fewer, sure findings beat a long list.
- A finding is something to change. Checks that passed belong in the summary, not in the findings.

## The findings format
Write the review down in this shape before telling the person (in `~/work/review-<page>.json`), so every finding has its evidence, then share it as a short list (review-the-storefront):

```json
{
  "summary": "One or two sentences on the page's state.",
  "findings": [
    {
      "issue": "What's wrong, in the shopper's terms",
      "where": "Home page: the hero “New season”",
      "file": "app/blocks/Hero.tsx",
      "evidence": "check",
      "source": "axe color-contrast",
      "severity": "major",
      "confidence": "high",
      "suggestion": "A specific change you can make, such as a darker button colour"
    }
  ]
}
```

`evidence` is `check`, `rule`, `analytics`, `benchmark` or `simulation`; `source` is the check, the rule id or the data you used. Leave out `file` when the finding isn't about one block.

## What a review can't decide
- Brand taste (colours, fonts, voice) is the merchant's call; raise it only when a check or rule is broken.
- Most stores don't have the traffic for A/B tests: at a 2% conversion rate, telling a 20% lift apart takes about 21,000 visitors for each version. Suggest a test only when the store's analytics show that traffic.
- A review changes nothing. Apply only the findings the merchant accepts, on a change request, and review the same page at most three times in a session.

## How rules get here
Every rule in the rulebook was checked by a person against real reviews before it was added. Don't invent rules; if something seems to need one, say so in the summary.
