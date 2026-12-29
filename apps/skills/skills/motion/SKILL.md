---
name: motion
description: Use when adding or reviewing animation and transitions on the storefront - entrances, hovers, carousels and the cart - so motion helps rather than distracts.
metadata:
  title: Motion
  audiences: [merchant]
---

## Principles
- Motion explains: a drawer slides from where it opens, an added item lands in the cart. It never just decorates.
- Short and soft: 150–300ms, ease-out for entrances, ease-in for exits. Nothing loops forever except loading states.
- Respect reduced motion: the template's base styles shorten animations for people who ask; don't override that.

## Tools
- Tailwind transitions for hovers and states (`transition-colors duration-200`), `tw-animate-css` classes for entrances (`animate-in fade-in slide-in-from-bottom-4`).
- Radix components in `app/components/ui` already animate open and close.
- Reach for a motion package only for real choreography (add-a-package).

## Avoid
- Animating layout properties that shift the page (width, height, top) after load: layout shift hurts both shoppers and SEO.
- Auto-playing carousels; if there's a carousel, it scrolls when the shopper swipes and shows that there's more.
- Hover-only reveals: phones have no hover, so anything hidden behind it must be reachable another way.

## Check
A screenshot (`eos designs screenshot --artifact-id <id> --revision cr/<n> --path <path> --device phone -q | view`) shows the settled state after the page loads, never the motion itself. Judge motion from the code and keep it simple: `rg -n "animate-|transition|duration-|motion" app` lists every animation; check each against the principles above. Nothing measures layout shift for you before going live, so never animate size or position on load.
