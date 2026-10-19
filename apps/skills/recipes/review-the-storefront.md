---
name: review-the-storefront
title: Get the UI expert's review
description: Use after building or changing a storefront design, before it goes live, or when the person asks whether their storefront works well - the UI expert's evidence-based findings, and applying the ones they accept.
audience: [merchant]
---

## Ask for a review
Review a studio design's draft by its id, or what shoppers see now through the live deployment's design and version:

```graphql
query WhatIsLive {
  studioRouting { live { design version } }
}
```

Then call `review_storefront` with the `design`, the `path` (such as `/` or `/products/<slug>`), the `version` for what's live (leave it out for the draft) and, if the person cares about something in particular, a short `focus`. It takes a minute or two. Stores without a live deployment show EndofSzn's standard storefront, which isn't reviewed.

## Share the findings
The answer is a summary and up to six findings, each with the issue, where it is (and the block's file when the expert can tell), the evidence (`check`, `rule`, `analytics`, `benchmark` or `simulation`) and its source, severity, confidence and a suggestion. Tell the person the summary in a sentence and the findings in a short list, blockers and checks first, and say which rest on a fixed check and which on a rule. A simulation is only an idea to test.

## Apply what they accept
Ask with ask_user which findings to apply (multiple choice, one option per finding, plus "None for now"). Apply only the accepted ones, as changes to the design's code with `runStudioCommand` (load `build-a-storefront` for how), each in the block's file the finding names, then check the result with a screenshot. The run's changes become one version of the design. Brand choices are the person's: don't apply a finding about taste unless they choose it.

## Pitfalls
- At most three reviews in a session; after that, sum up what's left and let the person decide.
- Don't review your own changes yourself, and don't change a finding's wording to soften or sharpen it.
- Going live is a deployment (deploy-a-studio-design), with the person's approval.
