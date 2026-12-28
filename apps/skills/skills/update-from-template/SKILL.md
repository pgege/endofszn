---
name: update-from-template
description: Use when the person asks for the newest storefront template or kit in an existing design, or a newer template or kit version is out, to merge its changes into the design on a change request without losing the design's own.
metadata:
  title: Bring in a template or kit update
  audiences: [merchant]
---

Designs own their code, so template and kit updates never change them on their own. Bring one in on a change request (storefront-code-rules), and explain the change in one or two sentences, in the person's terms ("better image loading on phones").

## Is there a newer template?
New designs are made from the latest template, so a fresh one shows it. Ask the person first (it adds a design to their list), then:

```bash
eos designs create --name "Template (for comparison)"     # prints its id and gitUrl
git clone <its gitUrl> ~/work/template
jq -r .templateVersion ~/work/template/.studio/manifest.json ~/work/<name>/.studio/manifest.json
```

Same version: nothing to bring in. Designs can't be deleted, so the comparison design stays in their list; rename it so it's clear (`eos designs rename --artifact-id <its id> --name "Template 2.3.0 (comparison)"`) and never publish it.

## Merge the template's changes
In the design's clone, on its change request's branch:

1. Find the template this design started from. A design made from the template has it as its first commit: `base=$(git rev-list --max-parents=0 HEAD)` and `git show $base:.studio/manifest.json | jq .templateVersion`. A duplicated design starts as a copy of its parent (`eos designs get --id <id> --fields "parentId"`): use the parent's first commit: `git remote add parent <parent's gitUrl> && git fetch parent && base=$(git rev-list --max-parents=0 parent/main)`. If neither is a plain template (a design brought over from the old studio), skip to step 4.
2. Bring the new template in as a remote and see what it changed since the base:

```bash
git remote add template ~/work/template && git fetch template
git diff --stat $base template/main -- . ':!DESIGN.md'
```

   `app/styles/app.css` differs partly because both were seeded with the store's brand; keep the design's tokens.
3. Apply the template's changes on top of the design's, with conflicts marked:

```bash
git diff $base template/main -- . ':!DESIGN.md' ':!app/styles/app.css' > ~/work/template.patch
git apply -3 ~/work/template.patch
git status --short && rg -n '^<<<<<<<|^>>>>>>>' app
```

   Resolve each conflict by keeping the design's look and taking the template's fixes. Copy new template files the design should have (new blocks, new kit helpers) with `git checkout template/main -- <path>`.
4. Without a usable base, compare file by file: `git diff HEAD template/main --stat`, then for each changed file the design never touched (`git log --oneline -- <path>` shows one commit) take the template's copy; for the files the design changed, read `git diff HEAD template/main -- <path>` and carry over only the fixes.
5. `npm ci && npm run typecheck && npm run lint && npm run build`, commit ("Template 2.3.0: …"), push, and look at the home page and a product page on both screens (mobile-first). The new `.studio/manifest.json` comes with the template, so it records the new version.

## A newer kit
`npm view @endofszn/storefront-kit version` against the version in `package.json`. To upgrade, on a change request: `npm install @endofszn/storefront-kit@<version> --save-exact`, read what changed (`node_modules/@endofszn/storefront-kit/KIT.md`), then `npm run typecheck && npm run lint && npm run build` and fix what breaks (usually a renamed import or a changed prop). Commit `package.json` and `package-lock.json`, push, and look at the pages.
