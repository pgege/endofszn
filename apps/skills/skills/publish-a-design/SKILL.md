---
name: publish-a-design
description: Use when the person wants a design on their live site, asks to publish, deploy, go live or roll back, asks what is live, or asks why a version can't go live.
metadata:
  title: Publish a design and roll back
  audiences: [merchant]
---

## What's live now
`eos designs live` says which design and version shoppers see, who set it and any failed checks it was published past. Nothing there means the store shows EndofSzn's standard storefront.

## Before publishing
- Only versions go live. A change request becomes the next version when it's merged: `eos change-requests merge --artifact-id <id> --number <n>`. The new version is exactly the change request as its preview shows (one that started from an older version leaves out what later versions added; say so). If it doesn't merge, the answer says why: failed type check or build (fix on the branch, push, merge again), or nothing changed (it has no work in it).
- Say the version's number: `eos designs get --id <id> --fields "versions { number title createdAt }"`.
- Run the go-live checks without publishing, and fix what they find first:

```bash
eos designs check-version --artifact-id <id> --version <n>
```

It takes a few minutes: it builds every page and opens up to eight of them on a phone and a desktop.
- **security scan**: no `eval`, raw HTML, cookies or added scripts in the design's code. Never overridable; fix it.
- **pages**: every page loads on both screens without console errors or the not-found page.
- **shopper journey**: the consent banner offers Allow and Decline with equal weight, Add to cart works, checkout is offered.
- **pictures**, **links**, **accessibility** (serious axe problems).
- **SEO review**: a title, description and canonical URL on every page, product JSON-LD. Warnings only; mention them and fix the ones that come from the code.

Page checks block publishing, but a person with the right may publish past them. Never decide that for them: fix the cause on a new change request, merge, and check the new version. If they want to publish past a failed page check anyway, they do it themselves in the dashboard.

## Publish
- Ask the person first with ask_user: "Publish version 12 now" or "Not yet". Then:

```bash
eos designs publish --artifact-id <id> --version <n>
```

The person approves it. It runs the go-live checks again and puts the version live; catalog and content changes reach the live site by themselves afterwards.
- Then give them the store's address (`eos store-profile --fields storefrontUrl`) and say what changed for shoppers.

## Roll back
Publishing an older version is a rollback: `eos designs get --id <id> --fields "versions { number title createdAt }"`, ask which one, then `eos designs publish --artifact-id <id> --version <older>`. Publishing another design's version switches the site to that design. Both need approval.
