---
name: ui-review-method
title: How to review a storefront
description: Use for every storefront review - the evidence to gather and in what order, how to rate each finding, the findings format, and what a review can't decide.
audience: [ui-expert]
---

## Evidence, strongest first
1. **Fixed checks** (`review___audit_page`): accessibility (axe, WCAG 2.2 AA, contrast, alt text), lab speed against the budgets (LCP 2.5 s, CLS 0.1, Total Blocking Time 200 ms) and broken internal links. These can block publishing, so report every serious one.
2. **The rulebook**: load the rules for the page (ux-rules-home-and-navigation, ux-rules-products-and-collections, ux-rules-accessibility-and-speed). Name the UI pattern you see, apply the rule that covers it, and cite its id. Don't raise anything a rule doesn't cover as more than a low-confidence note.
3. **The store's own analytics**, when the store has them: the funnel and Core Web Vitals from real visits (below). They count only visitors who allowed analytics where consent is needed. Treat fewer than 100 visitors, or fewer than 50 samples of a vital, as too few to rest a finding on.
4. **Benchmarks** for shared sections across stores, when given.
5. **Simulated shoppers**: only as ideas to test, always labelled as a simulation, never as proof.

## What every storefront already has
A studio design draws its own header, footer and pages. Every store also has, outside the design:
- **Cart and checkout:** EndofSzn's own, shared by every store and set in the store's settings, not in the design.
- **The standard storefront:** stores without a live design show EndofSzn's standard storefront in the store's brand: the logo or store name, **Shop** (every product, with search and collection filters), **Orders** or **Find my order**, the cart and Sign in.

Never report one of these as missing, and before reporting anything as missing, check the screenshot.

## Gather it
- Read the store first: `merchant___run_query` with `storeProfile { name storefrontUrl }`. A preview link (`/d/...`) shows a studio design's draft; its blocks live in `app/blocks`, so name the block's file when you can tell which one a finding is about.
- Audit the page you were asked about, on both screens, with `review___audit_page`. Use the URL you were given; a preview link reviews a draft.
- Look at it with `review___capture_page` to check the rules that need eyes: hierarchy, what's above the fold, crowding. Screenshots miss what happens on hover, tap and scroll; say so when a finding rests on one.
- Read the store's own numbers as aggregates. Real-visit vitals outrank the lab's when they have enough samples; a step where the funnel drops sharply points at the page to look at. Cite them as `analytics` evidence, with the query as the source:

```graphql
query StoreNumbers {
  storefrontFunnel(days: 30) { visitors conversionRate steps { type label visitors fromPrevious } }
  storefrontWebVitals(days: 30) { metric device p75 samples rating }
}
```

## Rate each finding
- **severity**: `blocker` (a shopper can't buy or can't use the page, or a WCAG AA failure on the main path), `major` (likely to lose sales or trust), `minor` (polish).
- **confidence**: `high` for fixed checks and clear rule matches, `medium` when the rule fits but the screenshot leaves doubt, `low` for anything else.
- Six findings at most, strongest evidence and highest severity first. Fewer, sure findings beat a long list.
- A finding is something to change. Checks that passed belong in the summary, not in the findings.

## The findings format
Answer with only this JSON:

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
      "suggestion": "A specific change the builder can make, such as a darker button colour"
    }
  ]
}
```

`evidence` is `check`, `rule`, `analytics`, `benchmark` or `simulation`; `source` is the check, the rule id or the data you used. Leave out `file` when the finding isn't about one block.

## What a review can't decide
- Brand taste (colours, fonts, voice) is the merchant's call; raise it only when a check or rule is broken.
- Most stores don't have the traffic for A/B tests: at a 2% conversion rate, telling a 20% lift apart takes about 21,000 visitors for each version. Suggest a test only when the store's analytics show that traffic.
- You review; you never change the design. The builder applies the findings the merchant accepts, and asks you again at most three times in a session.

## How rules get here
Every rule in the rulebook was checked by a person against real reviews before it was added. Don't invent rules; if something seems to need one, say so in the summary.
