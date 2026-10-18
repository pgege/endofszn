---
name: fix-storefront-errors
title: Fix storefront errors
description: Use when a command result shows compile, type, lint or runtime errors, the preview didn't render, a check failed, or the person reports something broken on the storefront.
audience: [builder]
---

## Read the result first
Every command result says what it found:
- **Compile**: a syntax error; the preview keeps the last good render until it's fixed. The line number is exact.
- **Preview rendered with runtime errors**: the page threw while rendering; the preview rolled back to the last good render. Look for undefined values (data not loaded yet, a missing content field) and wrong imports.
- **Preview didn't confirm within 5 s**: usually an infinite loop (a state update during render, an effect without dependencies) or a crash before React mounted.
- **Types**: TypeScript errors anywhere in the project. Fix the first one first; later ones often follow from it.
- **Lint**: rules for hooks, accessibility (`jsx-a11y`), banned APIs and content in blocks.

## Find the cause
- `cat -n` the file around the line; `rg -n "name" app` for where something is defined or used.
- `studio diff` shows what changed since the last version. If a working version exists, `studio diff --version N` narrows it down.
- On the page: `studio screenshot`, then `studio eval "document.querySelector('main')?.innerText.slice(0, 300)"` to see what rendered.
- Route data: run the route's `load` logic with the same slug in run_query terms (the kit's `shop.*` calls map to the Shop API).

## Fix, then prove it
Make the smallest change that fixes the cause, not the symptom. Re-read the result: no compile, type or lint errors, and the preview rendered the new draft with no errors. Then open the page that was broken. For a failed `studio check`, run it again after the fix.

## When it's not the code
A product without a picture, an empty collection or a missing content value is store data: handle it in the design (an empty state, a placeholder that only shows in previews) and tell the person what to add.
