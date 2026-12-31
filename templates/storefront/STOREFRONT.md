# Storefront design guide

This is a React Router 7 storefront for one EndofSzn store. Pages are prerendered as static HTML for search engines and come alive in the browser. The design is yours to change: layout, typography, colour, motion and components are all this design's own code. Read `node_modules/@endofszn/storefront-kit/KIT.md` for the kit's API.

## Structure

- `app/root.tsx`: the document, the kit and the security policy. Protected: leave it as it is.
- `app/layout.tsx`: what wraps every page (header, footer, cart). Change freely; `app/blocks/AnnouncementBar.tsx` is ready to add.
- `app/routes.ts` and `app/routes/`: home, collections, products, the cart and not found. Add pages here as route files (an about page is `app/routes/about.tsx`); every page without data is prerendered automatically.
- `app/blocks/`: page sections in several styles (three heroes, product rows and grids, collections, a lookbook, a story, reviews, questions, the header and the footer). Restyle them, copy them into new blocks, or replace them.
- `app/components/ui/`: shadcn components themed by the design tokens. `app/components/`: the product card, the cart sheet, the consent banner and the shopping assistant (`assistant-panel.tsx` loads `assistant-chat.tsx` for signed-in shoppers; restyle the chat panel freely).
- `app/styles/app.css`: the design system. Colours (OKLCH, with semantic names such as `--primary` and `--muted-foreground`), the fonts, the display size and the radius scale live here. Change the tokens before changing classes.
- `DESIGN.md`: this design's decisions and the merchant's preferences. Read it before starting and keep it up to date.

## Rules

1. Copy is code: write shopper-facing words as plain text inside their elements (`<h1 className="…">Made in small runs</h1>`), so they're easy to find and change. Lists that repeat (questions, reviews, looks) live in an array at the top of their block.
2. Never invent facts: prices, stock, reviews, policies, contact details or claims come from the store or the merchant. Leave a field empty rather than making something up.
3. Store data comes from the kit (`shop.*`). Routes with data define `async function load(...)`, then `export const loader = load;` and `export const clientLoader = clientLoaderFor(load);` as two separate exports.
4. Pictures come from the catalog through the kit's `<Image>`, or from the store's Assets through `<Picture src="/media/..." />` (ask the owner which picture to use rather than leaving one empty). No photos in the code, no pictures from other sites.
5. Use `useCheckout().start()` for checkout and never build payment pages. Keep the consent banner's Allow and Decline equally easy to choose, and keep the footer's Privacy choices.
6. Order pages are EndofSzn's, on the checkout host: link to them with `useOrders().open()` (the shopper's orders, or Find my order for guests), as the footer does, and never build order pages. Keep `<AssistantPanel />` in the layout so signed-in shoppers can ask the store's assistant.
7. No `eval`, raw HTML, cookies, inline scripts or iframes. Packages come from the store's registry (`npm ci`; there's no other internet).
8. Every page must work on a phone first: tap targets of at least 44 pixels, no sideways scrolling, and the main action visible without hunting.
9. Accessibility is part of done: real buttons and links, labels on icon buttons, alt text on pictures that carry meaning, and text contrast of at least 4.5 to 1.

## Commands

- `npm ci` once, then `npm run typecheck`, `npm run lint`, `npm run build`; `npx prettier --write app` formats.
- This design is a git repository: work on a change request branch, commit and push. Every push is type checked, built and previewed; `eos designs screenshot … -q | view` shows a page, and merging (`eos change-requests merge`) makes the next version. Pictures never go in the repository.
