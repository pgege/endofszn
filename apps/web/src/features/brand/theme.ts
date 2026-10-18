import { contrast, FONT_STACKS, luminance, readableOn } from '@endofszn/store-brand'
import type { StoreBrand } from './api'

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

const font = (name: string | null) => (name && name in FONT_STACKS ? FONT_STACKS[name as keyof typeof FONT_STACKS] : null)

export function themeVariables(brand: StoreBrand, dark: boolean): Record<string, string> {
  const vars: Record<string, string> = {}
  if (brand.primary) {
    const primary = legible(brand.primary, dark ? '#0a0a0a' : '#ffffff')
    Object.assign(vars, {
      '--primary': primary,
      '--primary-foreground': readableOn(primary),
      '--primary-hover': mix(primary, '#000000', 0.85),
      '--ring': primary,
      '--accent': `color-mix(in srgb, ${primary} 12%, var(--background))`,
      '--accent-foreground': 'var(--foreground)',
    })
  }
  if (brand.accent) {
    vars['--accent'] = `color-mix(in srgb, ${brand.accent} 14%, var(--background))`
    vars['--accent-foreground'] = 'var(--foreground)'
  }
  const body = font(brand.bodyFont)
  const heading = font(brand.headingFont)
  if (body) vars['--font-sans'] = body
  if (heading) vars['--font-heading'] = heading
  if (brand.radius) vars['--radius'] = brand.radius
  return vars
}
