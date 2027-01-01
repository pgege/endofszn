---
name: suggest-variations
description: Use when the person wants to see options, can't choose a direction, or asks for something open-ended like "make it pop" - build up to three directions side by side as change requests and let them pick.
metadata:
  title: Suggest variations
  audiences: [merchant]
---

## 1. Choose the directions
Pick two or three that differ in a way the person will notice (style-directions), fit the store, and answer their brief. Name each in lowercase with dashes (`calm-editorial`, `bold-modern`) and write a brief of a few sentences for each: mood, type, colour, imagery and layout.

## 2. One change request each
Variations are change requests side by side on the same design, each from the latest version; main doesn't change until one is merged.

```bash
eos change-requests open --artifact-id <id> --title "Variation: calm-editorial"
eos change-requests open --artifact-id <id> --title "Variation: bold-modern"
cd ~/work/<name> && git fetch
```

Note each one's number and branch. Only make variations when the person asks for options, and build every one you open: an empty change request (no pushed work) is a mistake the person has to clean up.

## 3. Build each one
One at a time: `git checkout <its branch>`, build the direction from its brief (build-a-storefront, steps 4 and 5), `npm run typecheck && npm run lint && npm run build`, commit, push. Keep the copy and the sections the same unless the brief says otherwise, so the person compares the look, not the words. Spend about the same effort on each.

## 4. Check each one
For each, confirm its push printed passing checks and look at it on both screens:

```bash
eos designs screenshot --artifact-id <id> --revision cr/<n> --path / --device phone -q | view
eos designs screenshot --artifact-id <id> --revision cr/<n> --path / --device desktop -q | view
```

If one is broken or misses its brief, fix it on its branch, or say what's wrong with it.

## 5. Let the person choose
Say in one line what each looks like. The end of your turn shows each as a card the person can open; in the design page's version button they sit under the version they started from. Ask with ask_user which to use, offering each name plus "None of these".

## 6. Use the choice
- Merge the chosen one: `eos change-requests merge --artifact-id <id> --number <n>`. It becomes the next version, exactly as its preview shows; nothing goes live. If another one is chosen later instead, merging it makes the version after, exactly that one (the first stays in the history).
- Close the others: `eos change-requests close --artifact-id <id> --number <m>`. Their work is kept and can be reopened.
- Note the chosen direction in DESIGN.md (on a new change request, or in the chosen one before merging).
- For later changes, open a new change request from main.
