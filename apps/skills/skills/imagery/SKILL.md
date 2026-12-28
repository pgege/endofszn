---
name: imagery
description: Use when deciding how the storefront uses pictures - product and lifestyle photos, the hero, crops and ratios, empty states - and when adding pictures for the person.
metadata:
  title: Imagery
  audiences: [merchant]
---

## Where pictures come from
- Products and collections have their own pictures in the catalog; use them through the kit's `Image` with the product or collection asset.
- Everything else (hero, lookbook, story) is a picture from the store's Assets, drawn with the kit's `Picture` and its `/media/...` preview path. Get a picture into Assets with importAssetFromUrl (a public address the person gives, such as their own site) or `eos files promote --id <file id>` (a file attached in the chat, or a picture made or edited in the chat with make-and-edit-pictures), then put its preview path (the part from `/media/`) in `src`. Store pictures already in Assets: `eos assets list --fields "id name preview"`.
- Never commit a picture to the design: pushes with pictures are refused.
- Never put photos in the code, take them from other sites without the person's say, or describe pictures that don't exist.

## Using them well
- Pick one treatment and keep it: square product shots on a light ground, or tall lifestyle crops; consistent ratios in a grid (`aspect-[4/5]`).
- The hero gets `priority`; nothing else does.
- `sizes` tells the browser how wide the picture shows (`(min-width: 768px) 50vw, 100vw`), so phones don't download desktop sizes.
- Respect the focal point the merchant set; `Picture` and `Image` follow it.
- Text over pictures needs a scrim or a solid panel (colour-and-contrast).

## Empty states
A `Picture` with `src=""` or a product without a picture shows as a striped placeholder in previews only. Tell the person which pictures to add, in one list at the end of your turn, rather than filling them with stand-ins, and offer to make the ones they don't have (make-and-edit-pictures). Make them only when they say so.
