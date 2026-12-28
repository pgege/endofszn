---
name: review-the-storefront
description: Use after building or changing a storefront design, before it goes live, or when the person asks whether their storefront works well - review it yourself with evidence, share the findings and apply the ones they accept.
metadata:
  title: Review the storefront
  audiences: [merchant]
---

## What to review
A change request (`cr/<n>`), a version (`v<n>`), or what shoppers see now:

```bash
eos designs live   # the live design and version; nothing means EndofSzn's standard storefront, which isn't reviewed
```

Pick the page (`/`, `/products/<slug>`, `/collections/<slug>`) and, if the person cares about something in particular, what to focus on.

## Review it
`cat /skills/ui-review-method/SKILL.md` and follow it: the evidence in order (the checks, the rulebook, the store's numbers), how to rate each finding, and the findings format. Review against the rules, not your memory of building it: a page you just made is the easiest one to miss problems on, so look at the screenshots fresh, read the code the finding names, and drop anything you can't point to.

## Share the findings
Tell the person the summary in a sentence and the findings in a short list, blockers and checks first, saying which rest on a check, which on a rule, and which on the store's numbers. A finding with low confidence says so.

## Apply what they accept
Ask with ask_user which findings to apply (multiple choice, one option per finding, plus "None for now"). Apply only the accepted ones, on a change request (storefront-code-rules), each in the block's file the finding names. Push, then look at the result with a screenshot and confirm the push's checks passed. Brand choices are the person's: don't apply a finding about taste unless they choose it.

## Pitfalls
- At most three reviews of the same page in a session; after that, sum up what's left and let the person decide.
- Don't reword a finding to soften or sharpen it once you've rated it.
- Going live is a separate step (publish-a-design), with the person's approval.
