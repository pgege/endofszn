import { contrast, DesignTokens, FONT_STACKS, luminance, readableOn } from '@endofszn/storefront-design'

function rgb(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function mix(color: string, base: string, weight: number) {
  const [a, b] = [rgb(color), rgb(base)]
  return `#${a.map((channel, index) => Math.round(channel * weight + b[index] * (1 - weight)).toString(16).padStart(2, '0')).join('')}`
}

export function legible(color: string, background: string, ratio = 4.5) {
  const toward = luminance(background) < 0.4 ? '#ffffff' : '#000000'
  let result = color
  for (let step = 1; step <= 20 && contrast(result, background) < ratio; step++) {
    result = mix(toward, color, step / 20)
  }
  return result
}

export function themeVariables(tokens: DesignTokens, dark: boolean): Record<string, string> {
  const primary = legible(tokens.color.primary.$value, tokens.color.background?.$value ?? (dark ? '#0a0a0a' : '#ffffff'))
  const vars: Record<string, string> = {
    '--primary': primary,
    '--primary-foreground': readableOn(primary),
    '--primary-hover': mix(primary, '#000000', 0.85),
    '--ring': primary,
    '--accent': `color-mix(in srgb, ${primary} 12%, var(--background))`,
    '--accent-foreground': 'var(--foreground)',
  }
  const background = tokens.color.background?.$value
  const text = tokens.color.text?.$value
  if (background && text) {
    Object.assign(vars, {
      '--background': background,
      '--foreground': text,
      '--card': background,
      '--card-foreground': text,
      '--popover': background,
      '--popover-foreground': text,
      '--secondary': mix(text, background, 0.06),
      '--secondary-foreground': text,
      '--muted': mix(text, background, 0.06),
      '--muted-foreground': mix(text, background, 0.62),
      '--accent': mix(primary, background, 0.12),
      '--accent-foreground': text,
      '--border': mix(text, background, 0.14),
      '--input': mix(text, background, 0.18),
    })
  }
  if (tokens.font.body) vars['--font-sans'] = FONT_STACKS[tokens.font.body.$value]
  if (tokens.font.heading) vars['--font-heading'] = FONT_STACKS[tokens.font.heading.$value]
  if (tokens.radius.base) vars['--radius'] = tokens.radius.base.$value
  return vars
}

export function fixedScheme(tokens: DesignTokens): 'light' | 'dark' | null {
  const background = tokens.color.background?.$value
  return background ? (luminance(background) < 0.4 ? 'dark' : 'light') : null
}
