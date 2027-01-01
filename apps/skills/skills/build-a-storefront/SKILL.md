---
name: build-a-storefront
description: Use when the person wants a new storefront built or the design rebuilt from a brief - the home page, header, footer and the look of the whole site. Start every big build here.
metadata:
  title: Build a storefront
  audiences: [merchant]
---

## 1. Read before writing
- `cat /skills/storefront-code-rules/SKILL.md` for how to get the design, work on a change request and push.
- Which design: `eos designs list --fields "id name gitUrl"` and `eos designs live` (what shoppers see now). A new one is `eos designs create --name "<name>"`, made from the template with the store's brand (Settings > Brand).
- Open a change request for the build, clone, check out its branch, `npm ci`. Then, in one command: `cat STOREFRONT.md DESIGN.md app/styles/app.css app/routes/home.tsx && ls app/blocks app/routes`.
- Look up the store with eos: its name (`eos active-channel --fields "code currencyCode"`), what it sells (`eos collections list --fields "id name slug"`, a dozen products with `eos products list --take 12 --fields "name slug featuredAsset { preview }"`), and its brand if the person set one (`eos store-brand --fields "primary accent headingFont bodyFont radius logo { preview }"`). Never guess what the store sells.

## 2. A brief in one question
If the person gave a clear direction, follow it. Otherwise ask one multiple-choice question with ask_user: the feeling (calm and editorial, bold and modern, warm and handmade, minimal and technical), and offer "Try three directions" (`cat /skills/suggest-variations/SKILL.md`). Read art-direction and the matching section of style-directions before choosing type and colour.

## 3. Plan in three lines
Say what you will build: the direction, the home page's sections in order, and which blocks you will restyle or write. Keep it to what the store has: a store with two collections gets no collection grid of six.

## 4. Tokens first, then blocks
1. Change `app/styles/app.css` first: colours (OKLCH, semantic names), the two fonts, the display size and the radius. Most of the look comes from here.
2. Restyle the blocks you use. Copy a block to a new file when you need a different one; keep each block one section with one job.
3. Write the copy for this store straight into the blocks, as plain text inside each element. Pictures come from the store's Assets (imagery); where the store has none yet, leave `<Picture src="" />` (an empty box) and list the pictures to add, rather than inventing them.
4. Compose the home page in `app/routes/home.tsx` from the blocks.

Commit and push after each step (`npm run typecheck && npm run lint` first), so every step has a preview; each push's checks run in the background and their result starts a turn of yours, so carry on with the next step.

## 5. Look at it like a shopper
After each push, look at the home page, a product and a collection on both screens:

```bash
eos designs screenshot --artifact-id <id> --revision cr/<n> --path / --device phone -q | view
eos designs screenshot --artifact-id <id> --revision cr/<n> --path / --device desktop -q | view
eos designs screenshot --artifact-id <id> --revision cr/<n> --path /products/<slug> --device phone -q | view
```

A screenshot shows the first screen only; judge the rest of the page from the code (section order, spacing classes, what each block renders when data is missing). Fix what looks wrong before moving on: spacing, contrast, long words, empty states. `git push` prints the server's checks and the preview's address when it returns.

## 6. Finish
- Update DESIGN.md with the direction, fonts, colours and the person's preferences, and push.
- Review it yourself, once, with review-the-storefront (its findings, then the ones the person accepts).
- When the person is happy, merge: `eos change-requests merge --artifact-id <id> --number <n>`. That makes the next version; going live is separate (publish-a-design).
- End with two sentences on what you built and what to look at.
