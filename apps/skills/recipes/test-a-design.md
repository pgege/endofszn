---
name: test-a-design
title: Test a design against the live one
description: Use when the person wants to know whether a new design sells better, to start, follow or stop a test of a revision against the live design, or asks why a test isn't possible.
audience: [merchant]
---

## Check the traffic first
Most stores don't have the visitors for a test: telling a 20% change in orders apart takes about 21,000 visitors for each version at a 2% conversion rate. EndofSzn refuses a test that would take longer than 8 weeks.

```graphql
query TestReadiness {
  designExperimentReadiness { canStart weeklyVisitors conversionRate visitorsNeeded weeksNeeded reason }
}
```

If `canStart` is false, tell the person the `reason` in your own words and offer a before and after comparison instead: preview links of both revisions, and the funnel (`storefrontFunnel`) a few weeks before and after publishing.

## Start a test
The test compares a saved revision (usually the draft) with the live design. Each visitor who allows analytics always sees the same one; everyone else sees the live design. Publishing and scheduling wait until the test stops. Ask with ask_user before starting, saying how many weeks it should take.

```graphql
query RevisionToTest {
  storeDesign { draft { id number } published { id number } scheduled { number } }
}
```

```graphql
mutation StartTest($revisionId: ID!) {
  startStoreDesignExperiment(revisionId: $revisionId) { id status visitorsNeeded }
}
```

## Follow it

```graphql
query TestResults {
  storeDesignExperiment {
    status startedAt verdict lift visitorsNeeded
    control { revision { number } visitors orders conversionRate }
    variant { revision { number } visitors orders conversionRate }
  }
}
```

`verdict` is `collecting` until each version has `visitorsNeeded` visitors; then `variant-better`, `control-better` or `no-clear-difference`, at 95% confidence. Don't call a winner while it's collecting, however the numbers look.

## Stop it
Stop with `publishVariant: true` to publish the tested revision, or `false` to keep the live design. Ask with ask_user which one.

```graphql
mutation StopTest($publishVariant: Boolean!) {
  stopStoreDesignExperiment(publishVariant: $publishVariant) { published { number } }
}
```

## Pitfalls
- A scheduled publish must be cancelled before a test starts (publish-a-design).
- One test at a time per store.
- Visitors who decline analytics, and visitors where consent wasn't given, aren't counted and always see the live design.
