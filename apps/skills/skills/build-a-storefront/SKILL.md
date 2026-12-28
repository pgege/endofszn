---
name: build-a-storefront
description: Use when the person wants a new storefront built or the design rebuilt from a brief - the home page, header, footer and the look of the whole site. Start every big build here.
metadata:
  title: Build a storefront
  audiences: [merchant]
---

## 1. Read before writing
In one command each: `cat STOREFRONT.md DESIGN.md`, `studio status`, `ls app/blocks app/routes`, `cat app/styles/app.css app/routes/home.tsx`. Then look up the store with run_query: its name, what it sells (`collections`, a dozen `products` with `featuredAsset`), and its brand if the person set one. Never guess what the store sells.

## 2. A brief in one question
If the person gave a clear direction, follow it. Otherwise ask one multiple-choice question with ask_user: the feeling (calm and editorial, bold and modern, warm and handmade, minimal and technical), and offer "Try three directions" (follow suggest-variations). Load art-direction and the matching section of style-directions before choosing type and colour.

## 3. Plan in three lines
Say what you will build: the direction, the home page's sections in order, and which blocks you will restyle or write. Keep it to what the store has: a store with two collections gets no collection grid of six.

## 4. Tokens first, then blocks
1. Change `app/styles/app.css` first: colours (OKLCH, semantic names), the two fonts, the display size and the radius. Most of the look comes from here.
2. Restyle the blocks you use. Copy a block to a new file when you need a different one; keep each block one section with one job.
3. Write the copy for this store straight into the blocks, as plain text inside each element, so the person can also edit it on the preview. Leave pictures as `<Picture src="" />` for the person to choose rather than inventing them.
4. Compose the home page in `app/routes/home.tsx` from the blocks.

## 5. Look at it like a shopper
After each step: `studio open / --phone --desktop --screenshot` (both screens in one call). Open a product and a collection, add to cart with `studio click "Add to cart"`, and scroll the home page to the bottom. Fix what looks wrong before moving on: spacing, contrast, long words, empty states.

## 6. Finish
Update DESIGN.md with the direction, fonts, colours and the person's preferences. Run `studio check` and fix what it reports. Ask the UI expert (`ui_expert`) once for the draft, following review-the-storefront: check its findings, then apply the ones the person accepts. End with two sentences on what you built and what to look at.
