---
name: review-the-storefront
description: Use after building or changing a storefront design, before it goes live, or when the person asks whether their storefront works well - the UI expert's evidence-based findings, and applying the ones they accept.
metadata:
  title: Get the UI expert's review
  audiences: [merchant]
---

## Ask for a review
Review a studio design's draft by its id, or what shoppers see now through the live deployment's design and version:

```graphql
query WhatIsLive {
  studioRouting { live { design version } }
}
```

Then ask `ui_expert`, in one message: the design's id, the page (such as `/` or `/products/<slug>`), "the draft" or the live version, and, if the person cares about something in particular, what to focus on. It takes a minute or two, and its work shows as a card the person can open. Stores without a live deployment show EndofSzn's standard storefront, which isn't reviewed.

## Check the findings
The answer is a summary and up to six findings, each with the issue, where it is (and the block's file when the expert can tell), the evidence (`check`, `rule`, `analytics`, `benchmark` or `simulation`) and its source, severity, confidence and a suggestion. Before telling the person, check each finding against what it cites, with read-only commands, which run without asking: `cat -n` the file and lines it names, `studio open <path>` for the page's outline, `studio open <path> --phone --screenshot` or `--desktop` for what it describes, and `studioPreviewAudit` again for a check. Keep the findings that hold, and leave out or mark the ones you couldn't confirm. Don't reword a finding to soften or sharpen it.

## Share the findings
Tell the person the summary in a sentence and the confirmed findings in a short list, blockers and checks first, saying which rest on a fixed check and which on a rule, and which you couldn't confirm. A simulation is only an idea to test.

## Apply what they accept
Ask with ask_user which findings to apply (multiple choice, one option per finding, plus "None for now"). Apply only the accepted ones, as changes to the design's code with `runStudioCommand` (load `build-a-storefront` for how), each in the block's file the finding names, then check the result with a screenshot. The run's changes become one version of the design. Brand choices are the person's: don't apply a finding about taste unless they choose it.

## Pitfalls
- At most three reviews in a session; after that, sum up what's left and let the person decide.
- Ask the UI expert rather than judging your own changes yourself; checking its findings is about whether the evidence holds, not about agreeing.
- Going live is a deployment (deploy-a-studio-design), with the person's approval.
