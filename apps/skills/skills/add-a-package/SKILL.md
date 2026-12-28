---
name: add-a-package
description: Use when a design needs an npm package - an animation or carousel library, an icon set, a date or markdown helper - to check it's needed, install it from the store's registry and keep the site fast.
metadata:
  title: Add a package
  audiences: [merchant]
---

## Before installing
- Prefer what's there: Tailwind and `tw-animate-css` for motion, `lucide-react` for icons, Radix through `app/components/ui` for menus, dialogs, accordions and selects. A few lines of code beat a package.
- A package must work in the browser and in prerendering, be maintained, and stay small. Check its size and last release with `npm view <name> version dist.unpackedSize time.modified`.
- Never install packages that need native builds, run servers, or reach other sites at runtime.

## Install
In the design's clone, on its change request's branch (storefront-code-rules):

```bash
npm install <name>@<version> --save-exact
git diff --stat   # package.json and package-lock.json changed
```

The store's registry is the only one your computer can reach; a package it doesn't have can't be installed, so say so and use what's there. Commit both files: the server installs from the lockfile for the checks and the preview.

## After installing
- Import only what you use (`import { motion } from 'motion/react'`).
- `npm run typecheck && npm run lint && npm run build`: the build must still pass, and its output shows the bundle sizes; a package that adds more than about 50 kB to the page is rarely worth it.
- Push, check the push's results (`eos designs get --id <id> --fields "changeRequests { number checks { name status message } }"`), and look at the page with `eos designs screenshot --artifact-id <id> --revision cr/<n> --path <path> --device phone -q | view`.
- Note the package and why in DESIGN.md.

## Removing
`npm uninstall <name>`, then remove its imports, and commit `package.json` and `package-lock.json`. Unused packages slow every install.
