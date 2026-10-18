# Tailwind CSS 4 in a storefront design

Designs use Tailwind 4.3 through `@tailwindcss/vite`. There is no `tailwind.config.js`: the theme lives in CSS, in `app/styles/app.css`.

## The theme

- `:root` holds the design's tokens as CSS variables (`--primary`, `--background`, `--radius`, …), and `@theme inline` turns them into utilities: `--color-primary: var(--primary)` gives `bg-primary`, `text-primary`, `border-primary`, `ring-primary`.
- The colours every design has: `background`/`foreground`, `card`, `popover`, `primary` (with `primary-hover` and `primary-foreground`), `secondary`, `muted`/`muted-foreground`, `accent`, `highlight`, `destructive`, `border`, `input`, `ring`, `inverse`/`inverse-foreground`. Pair each surface with its `-foreground` for text on it.
- Fonts: `font-sans` for text, `font-display` for headings; `text-display` is the fluid hero size with its own line height and tracking.
- Corners: `rounded-sm`, `rounded-md`, `rounded-lg`, `rounded-xl` follow `--radius`.
- A new token is a variable in `:root` plus a `--color-…` (or `--font-…`, `--text-…`) line in `@theme inline`. Change colours there, not with hex values in the markup.
- `@utility name { … }` adds a utility of your own; `@apply` works inside CSS, but prefer utilities in the markup.

## Writing classes

- Classes must appear whole in the source: Tailwind finds them by reading the files, so `bg-${tone}` never works. Map values to full class names: `{ dark: 'bg-inverse text-inverse-foreground', light: 'bg-background' }[tone]`.
- Merge classes with `cn()` from `app/lib/utils` (clsx and tailwind-merge), so a later class wins: `cn('px-4 py-2', className)`.
- Spacing is a scale of 0.25rem: `p-4` is 1rem and any whole number works (`gap-7`, `mt-18`). Arbitrary values: `w-[37rem]`, `grid-cols-[1fr_2fr]`, `bg-(--brand)` for a CSS variable.
- Opacity: `bg-primary/90`, `text-foreground/70`.
- Sizes: `size-10` sets width and height; `aspect-square`, `aspect-4/5`, `aspect-video`.
- Text: `text-sm/6` sets size and line height together; `text-balance` for headings, `text-pretty` for paragraphs; `tracking-tight`; `line-clamp-2`.

## Screens and states

- Mobile first: unprefixed classes are for phones, then `sm:` (40rem), `md:` (48rem), `lg:` (64rem), `xl:` (80rem), `2xl:` (96rem). `max-md:` applies below md; `md:max-lg:` between the two.
- Container queries: `@container` on a parent, then `@md:grid-cols-2` on its children, for blocks that sit in columns of different widths.
- States: `hover:`, `focus-visible:` (always style focus for keyboards), `active:`, `disabled:`, `aria-expanded:`, `aria-[current=page]:`, `data-[state=open]:` (Radix sets `data-state`), `group-hover:` under a `group`, `peer-checked:` after a `peer`, `has-[img]:`, `not-last:`, `*:` for direct children.
- Motion: `transition`, `duration-300`, `ease-out`; wrap movement in `motion-safe:` and give `motion-reduce:` a still version. `tw-animate-css` adds `animate-in fade-in slide-in-from-bottom-4` and the matching `animate-out` classes.
- `dark:` follows the visitor's system setting; designs are light unless the brand asks otherwise.

## Names that changed from Tailwind 3

Models and older examples often use Tailwind 3 names. In Tailwind 4:

| Tailwind 3 | Tailwind 4 |
| --- | --- |
| `shadow-sm`, `shadow` | `shadow-xs`, `shadow-sm` |
| `rounded-sm`, `rounded` | `rounded-xs`, `rounded-sm` |
| `blur-sm`, `blur` | `blur-xs`, `blur-sm` |
| `outline-none` | `outline-hidden` (`outline-none` now removes the outline style) |
| `ring` (3px) | `ring-3`; plain `ring` is 1px |
| `bg-opacity-50`, `text-opacity-50` | `bg-black/50`, `text-black/50` |
| `flex-shrink-0`, `flex-grow` | `shrink-0`, `grow` |
| `overflow-ellipsis` | `text-ellipsis` |
| `decoration-clone` | `box-decoration-clone` |

Borders and rings default to `currentColor` now, so give them a colour: `border border-border`, `ring-2 ring-ring`.
