---
name: publish-a-design
title: Publish, schedule or revert the storefront design
description: Use when the person wants their design draft live now or at a set time, wants to cancel a schedule, or wants an earlier design back. Owners only; each step is approved every time.
audience: [merchant]
---

## Check first

```graphql
query DesignStatus {
  storeDesign { draft { id number } published { id number } publishedAt scheduled { id number } scheduledAt }
  storeDesignRevisions(take: 10) { id number note changes createdAt }
}
```

Tell the person what will change for shoppers: `compareStoreDesignRevisions(fromRevisionId: "<live id>", toRevisionId: "<draft id>")` gives it in words. Nothing live yet means the draft replaces EndofSzn's default storefront.

## Publish now

```graphql
mutation Publish($revisionId: ID) {
  publishStoreDesign(revisionId: $revisionId) { published { number } }
}
```

Leave out `revisionId` to publish the draft.

## Schedule

```graphql
mutation Schedule($at: DateTime, $revisionId: ID) {
  scheduleStoreDesign(at: $at, revisionId: $revisionId) { scheduled { number } scheduledAt }
}
```

with `{ "at": "2026-11-27T05:00:00.000Z" }` for the draft. The time is UTC: work it out from the person's time zone and say it back in theirs. It must be at least a minute ahead and at most a year. `{ "at": null }` cancels the schedule.

## Revert

```graphql
mutation Revert($revisionId: ID!) {
  revertStoreDesign(revisionId: $revisionId) { published { number } draft { number } }
}
```

Only to a revision before the live one; the draft stays as it is.

## Pitfalls
- Each of these asks the person to approve it every time; describe the change in run_mutation's `description`.
- The activity log records each step, including a scheduled publish when it happens.
