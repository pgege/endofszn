---
name: suggest-variations
description: Use when the person wants to see options, can't choose a direction, or asks for something open-ended like "make it pop" - build up to three directions side by side and let them pick.
metadata:
  title: Suggest variations
  audiences: [merchant]
---

## 1. Choose the directions
Pick two or three that differ in a way the person will notice (style-directions), fit the store, and answer their brief. Name each in lowercase with dashes (`calm-editorial`, `bold-modern`) and write a brief of a few sentences for each: mood, type, colour, imagery and layout.

## 2. Make them
For each, run `studio variation new <name>` with runStudioCommand on the design. Each variation starts as a copy of the draft with its own design id, workspace, preview and versions; the design itself doesn't change. The answer gives the variation's design id.

## 3. Have each one built
Ask `variation_builder` once per variation, in one message each: its design id, name and brief. The builders take turns, each on its own copy, their work shows as cards the person can open, and each answers with what makes its direction different. Don't build them yourself.

## 4. Check each one
For each variation, run `studio check` on its copy and look at it with `studio open / --phone --desktop --screenshot`. If one is broken or misses its brief, fix it on its copy, or say what's wrong with it.

## 5. Let the person choose
Say in one line what each looks like, and ask with ask_user which to use, offering each name plus "None of these". Each variation's new version shows as a card with a preview.

## 6. Use the choice
`studio variation use <name>` makes the design match it, as a new version the person can undo. Then `studio variation drop` the others. Keep working on the design itself, not the variation, for later changes. Note the chosen direction in DESIGN.md.
