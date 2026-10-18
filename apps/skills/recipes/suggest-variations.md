---
name: suggest-variations
title: Suggest variations
description: Use when the person wants to see options, can't choose a direction, or asks for something open-ended like "make it pop" - build up to three directions side by side and let them pick.
audience: [merchant]
---

## 1. Choose the directions
Pick two or three that differ in a way the person will notice (style-directions), fit the store, and answer their brief. Name each in lowercase with dashes (`calm-editorial`, `bold-modern`) and write a brief of a few sentences for each: mood, type, colour, imagery and layout.

## 2. Make them
For each, run `studio variation new <name>` with runStudioCommand on the design. Each variation starts as a copy of the draft with its own design id, workspace, preview and versions; the design itself doesn't change. The answer gives the variation's design id.

## 3. Build them at the same time
Call try_variation once per variation in the same turn, with its design id, name and brief. Each runs as a helper on its own copy and answers with what makes it different. Don't build them one after another yourself.

## 4. Let the person choose
Say in one line what each looks like, and ask with ask_user which to use, offering each name plus "None of these". The studio shows each variation's preview as a card.

## 5. Use the choice
`studio variation use <name>` makes the design match it, as a new version the person can undo. Then `studio variation drop` the others. Keep working on the design itself, not the variation, for later changes. Note the chosen direction in DESIGN.md.
