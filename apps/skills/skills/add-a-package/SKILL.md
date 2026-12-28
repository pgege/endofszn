---
name: add-a-package
description: Use when a design needs an npm package - an animation or carousel library, an icon set, a date or markdown helper - to check it's needed, install it from the studio's registry and keep the site fast.
metadata:
  title: Add a package
  audiences: [merchant]
---

## Before installing
- Prefer what's there: Tailwind and `tw-animate-css` for motion, `lucide-react` for icons, Radix through `app/components/ui` for menus, dialogs, accordions and selects. A few lines of code beat a package.
- A package must work in the browser and in prerendering, be maintained, and stay small. Check its size and last release with `npm view <name> version dist.unpackedSize time.modified`.
- Never install packages that need native builds, run servers, or reach other sites at runtime.

## Install
`npm install <name>@<version> --save-exact`. The studio's registry is the only one the workspace can reach. The result shows `package.json` and `package-lock.json` changed; the preview reloads with the new package bundled.

## After installing
- Import only what you use (`import { motion } from 'motion/react'`), and check the preview rendered with no errors.
- Run `studio check`: the production build and the smoke tests must still pass.
- Note the package and why in DESIGN.md.

## Removing
`npm uninstall <name>`, then remove its imports. Unused packages slow every install.
