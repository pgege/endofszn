---
name: colour-and-contrast
description: Use when choosing or changing the storefront's colours - the design tokens, accents, dark sections and states - and keeping every text readable.
metadata:
  title: Colour and contrast
  audiences: [merchant]
---

## Tokens, not classes
Colours are OKLCH tokens in `app/styles/app.css` with semantic names: `--background`, `--foreground`, `--primary` (buttons and links) with `--primary-hover` and `--primary-foreground`, `--muted` and `--muted-foreground`, `--accent`, `--highlight` (sale badges, small emphasis), `--inverse` for dark sections, `--border`, `--ring`. Change tokens, then use them through Tailwind (`bg-primary`, `text-muted-foreground`). Never write raw hex or rgb colours in blocks.

## Building a palette
- Start from the brand's main colour for `--primary`, then derive the rest by changing lightness, not hue: OKLCH makes that predictable (`oklch(L C H)`: lightness 0–1, chroma, hue).
- Neutrals carry most of the page. Warm a neutral slightly towards the brand's hue (small chroma, same hue) rather than using pure grey.
- One accent, used sparingly: a badge, a link underline, one section.

## Contrast
- Text needs 4.5:1 against its background (3:1 for text 24px and up, or 18.66px bold). Buttons' text against the button too.
- Check every pair you use (text token on its background token) before pushing. Save this once as `~/work/contrast.py`, then run it from the design's folder:

```python
import math, re, sys
css = open('app/styles/app.css').read()
tok = {n: tuple(float(v.rstrip('%')) / (100 if v.endswith('%') else 1) for v in vals.split()[:3])
       for n, vals in re.findall(r'--([\w-]+):\s*oklch\(([^)/]+)', css)}
def lum(L, C, H):
    a, b = C * math.cos(math.radians(H)), C * math.sin(math.radians(H))
    l, m, s = (L + 0.3963377774*a + 0.2158037573*b) ** 3, (L - 0.1055613458*a - 0.0638541728*b) ** 3, (L - 0.0894841775*a - 1.2914855480*b) ** 3
    rgb = [4.0767416621*l - 3.3077115913*m + 0.2309699292*s, -1.2684380046*l + 2.6097574011*m - 0.3413193965*s, -0.0041960863*l - 0.7034186147*m + 1.7076147010*s]
    r, g, b2 = (min(max(c, 0), 1) for c in rgb)
    return 0.2126*r + 0.7152*g + 0.0722*b2
for fg, bg in [p.split(':') for p in sys.argv[1:]]:
    x, y = sorted((lum(*tok[fg]), lum(*tok[bg])), reverse=True)
    print(f'{fg} on {bg}: {(x + 0.05) / (y + 0.05):.2f}:1')
```

`python3 ~/work/contrast.py foreground:background muted-foreground:muted primary-foreground:primary highlight:background inverse-foreground:inverse`
- Text over photos can't be computed: look at it in a screenshot (`eos designs screenshot ... -q | view`). The accessibility check before going live (axe, publish-a-design) catches contrast on the pages it opens.
- Muted text on muted backgrounds, light text over photos and coloured text on coloured sections fail most often. Over photos, add a scrim (`bg-black/40`) or put text beside the picture.

## Dark sections
Use `bg-inverse text-inverse-foreground` for a dark band. Check links and buttons inside it have their own readable colours.
