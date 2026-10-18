# Storefront design guide

This is a React Router 7 storefront for one EndofSzn store. Pages are prerendered as static HTML for search engines and come alive in the browser. The design is yours to change: layout, typography, colour, motion and components are all this design's own code. Read `node_modules/@endofszn/storefront-kit/KIT.md` for the kit's API.

## Structure

- `app/root.tsx`: the document, the kit and the security policy. Protected: leave it as it is.
- `app/layout.tsx`: what wraps every page (announcement bar, header, footer, cart). Change freely.
- `app/routes.ts` and `app/routes/`: home, collections, products, content pages, the cart and not found. Add routes here.
- `app/blocks/`: page sections in several styles (three heroes, product rows and grids, collections, a lookbook, a story, reviews, questions, the header and the footer). Restyle them, copy them into new blocks, or replace them.
- `app/components/ui/`: shadcn components themed by the design tokens. `app/components/`: the product card, the cart sheet and the consent banner.
- `app/styles/app.css`: the design system. Colours (OKLCH, with semantic names such as `--primary` and `--muted-foreground`), the fonts, the display size and the radius scale live here. Change the tokens before changing classes.
- `app/content.ts`: every word, picture and link the merchant can edit, with a default for each.
- `DESIGN.md`: this design's decisions and the merchant's preferences. Read it at the start of every turn and keep it up to date.

## Rules

1. Shopper-facing words, pictures and links go in `app/content.ts` and are drawn with `<Text>`, `<ContentImage>` and `<ContentLink>`, so the merchant can change them on the preview without you. Lint flags long text written straight into blocks.
2. Never invent facts: prices, stock, reviews, policies, contact details or claims come from the store or the merchant. Leave a field empty rather than making something up.
3. Store data comes from the kit (`shop.*`). Routes with data define `async function load(...)`, then `export const loader = load;` and `export const clientLoader = clientLoaderFor(load);` as two separate exports.
4. Pictures come from the catalog or the media library through the kit's `<Image>` and `<ContentImage>`. No photos in the code, no pictures from other sites.
5. Use `useCheckout().start()` for checkout and never build payment pages. Keep the consent banner's Allow and Decline equally easy to choose, and keep the footer's Privacy choices.
6. No `eval`, raw HTML, cookies, inline scripts or iframes. Packages come from npm through the studio's registry.
7. Every page must work on a phone first: tap targets of at least 44 pixels, no sideways scrolling, and the main action visible without hunting.
8. Accessibility is part of done: real buttons and links, labels on icon buttons, alt text on pictures that carry meaning, and text contrast of at least 4.5 to 1.

## Commands

- `npx react-router typegen && npx tsc`: types. `npx eslint app`: lint. `npx prettier --write app`: formatting.
- `studio screenshot / --phone`, `studio check` and the other studio commands look at and test the site.
