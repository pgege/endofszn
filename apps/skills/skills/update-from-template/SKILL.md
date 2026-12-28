---
name: update-from-template
description: Use when the studio status or the person says a newer storefront template is out, or a kit upgrade was flagged on the design, to merge the template's changes into this design without losing its own.
metadata:
  title: Bring in a template update
  audiences: [merchant]
---

## Template updates
Designs own their code, so template updates never change them on their own. To bring one in:
1. `studio template-merge` stages the update: it lists what changed, was added or removed in the template, and writes three copies of each changed file under `.studio/cache/template/`: `base/` (the template this design started from), `latest/` and `merged/` (the template's changes merged into this design's file, with conflicts marked `<<<<<<< design` … `>>>>>>> template`).
2. For each changed file, read the merged copy. Copy it into place if it has no conflicts and still suits the design; resolve conflicts by keeping the design's look and taking the template's fixes.
3. Copy new template files that the design should have (new blocks, new kit helpers) from `latest/`.
4. Check the preview and run `studio check`.
5. `studio template-merge --done` records the new template version.

Explain the change in one or two sentences, in the person's terms ("better image loading on phones").

## Kit upgrade flagged
When `studio status` shows a failed kit upgrade, the nightly update to a new kit version didn't pass the checks and the design stayed on its version. Read the failing lines, then run `npm install @endofszn/storefront-kit@<version> --save-exact`, fix what breaks (usually a renamed import or a changed prop; the kit's KIT.md in `node_modules` describes the new version), and run `studio check`.
