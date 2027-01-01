---
name: fix-storefront-errors
description: Use when a type check, lint or build fails, a push's checks or a merge failed, a go-live check failed, a screenshot shows a broken page, or the person reports something broken on the storefront.
metadata:
  title: Fix storefront errors
  audiences: [merchant]
---

## Read the result first
Run the checks yourself in the design's clone before pushing; each says what it found:
- **`npm run typecheck`**: TypeScript errors anywhere in the project, with exact file and line. Fix the first one first; later ones often follow from it.
- **`npm run lint`**: rules for hooks, accessibility (`jsx-a11y`) and banned APIs.
- **`npm run build`**: a syntax error, a bad import, or a page that threw while prerendering (look for undefined values when data is missing, and imports that don't exist).

`git push` returns once the server has run **packages**, **type check** and **production build** again on what you pushed, and prints each result (with the error when one failed) and the preview's address. Read them there; there's nothing to wait for. `couldn't run` means the checker didn't run: push again. A merge that didn't happen says why (`checks` or `conflict` with the files). A failed `eos designs check-version` names the check, page and device (publish-a-design lists them).

## Find the cause
- `cat -n` the file around the line; `rg -n "name" app` for where something is defined or used.
- `git diff main` shows what this change request changed; `git log --oneline` and `git diff <commit>` narrow it down to one commit. If an older version worked, find its commit with `eos designs get --id <id> --fields "versions { number commit title }"`, list what changed since with `git diff --name-status <commit> HEAD`, and read the old file with `git show <commit>:app/blocks/Hero.tsx`.
- On the page: `eos designs screenshot --artifact-id <id> --revision cr/<n> --path <path> --device phone -q | view`. A blank page or the not-found page usually means the route threw or a slug has no data.
- Route data: ask the store what the route's `load` asks, with the same slug (`eos products list --filter '{"slug":{"eq":"<slug>"}}' --fields "id name variants { id price }"`); the kit's `shop.*` calls map to the Shop API, so the fields can differ slightly.
- A conflict while bringing in the latest version: `git pull --rebase origin main`, fix the files git names (keep this change's intent and main's fixes), `git rebase --continue`, check, then `git push --force-with-lease` (the branch is this change request's own). If that push is refused, `git merge origin/main` instead and push normally.

## Fix, then prove it
Make the smallest change that fixes the cause, not the symptom. Run `npm run typecheck && npm run lint && npm run build` until all three pass, push, and confirm the push's checks passed. Then look at the page that was broken again. For a failed go-live check, merge the fix and run `eos designs check-version` on the new version.

## When it's not the code
A product without a picture or an empty collection is store data: handle it in the design (an empty state, a placeholder) and tell the person what to add.
