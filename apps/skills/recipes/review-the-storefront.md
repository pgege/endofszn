---
name: review-the-storefront
title: Get the UI expert's review
description: Use after building or changing a storefront design, before publishing, when the person asks whether their storefront works well, or about the storefront checks - the UI expert's evidence-based findings, and applying the ones they accept.
audience: [merchant]
---

## The storefront checks
The fixed checks (accessibility, speed and links) run every Monday and when the person presses Check now on the Design page, which shows the latest. When the person asks about them or to fix them, read them first:

```graphql
query LatestStorefrontCheck {
  storeDesignReviews(take: 1) { createdAt source summary findings { issue where sectionId severity suggestion } }
}
```

`runStoreDesignReview` runs them again now (it asks for approval and takes about half a minute). For the rulebook and a look at the screenshots, ask the UI expert as below.

## Ask for a review
Review the draft through a preview link, or what's live through the storefront address:

```graphql
mutation PreviewForReview {
  createDesignPreviewLink { url }
}
```

```graphql
query LiveAddress {
  storeProfile { storefrontUrl }
}
```

Then call `review_storefront` with the `url` (add a path such as `/pages/story` for another page) and, if the person cares about something in particular, a short `focus`. It takes a minute or two.

## Share the findings
The answer is a summary and up to six findings, each with the issue, where it is (and the section id), the evidence (`check`, `rule`, `analytics`, `benchmark` or `simulation`) and its source, severity, confidence and a suggestion. Tell the person the summary in a sentence and the findings in a short list, blockers and checks first, and say which rest on a fixed check and which on a rule. A simulation is only an idea to test.

## Apply what they accept
Ask with ask_user which findings to apply (multiple choice, one option per finding, plus "None for now"). Apply only those, as in edit-a-design-section, in one saved draft with a note such as "From the UI review". Brand choices are the person's: don't apply a finding about taste unless they choose it.

## Pitfalls
- At most three reviews in a session; after that, sum up what's left and let the person decide.
- Don't review your own changes yourself, and don't change a finding's wording to soften or sharpen it.
- Publishing is still publish-a-design, with the person's approval.
