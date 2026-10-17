import type { Appearance } from '@stripe/stripe-js'

function painter() {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  return (value: string, base?: string): string | undefined => {
    if (!context || !value) return undefined
    context.clearRect(0, 0, 1, 1)
    if (base) {
      context.fillStyle = base
      context.fillRect(0, 0, 1, 1)
    }
    context.fillStyle = '#010203'
    context.fillStyle = value
    if (context.fillStyle === '#010203') return undefined
    context.fillRect(0, 0, 1, 1)
    const pixel = context.getImageData(0, 0, 1, 1).data
    return `#${[pixel[0], pixel[1], pixel[2]].map(channel => channel.toString(16).padStart(2, '0')).join('')}`
  }
}

export function stripeAppearance(): Appearance {
  const paint = painter()
  const root = getComputedStyle(document.documentElement)
  const token = (name: string) => root.getPropertyValue(name).trim()
  const background = paint(token('--background')) ?? '#ffffff'
  const on = (value: string) => paint(value, background)
  const dark = document.documentElement.classList.contains('dark')
  return {
    theme: dark ? 'night' : 'stripe',
    variables: {
      colorPrimary: on(token('--primary')),
      colorBackground: background,
      colorText: on(token('--foreground')),
      colorTextSecondary: on(token('--muted-foreground')),
      colorDanger: on(token('--destructive')),
      fontFamily: getComputedStyle(document.body).fontFamily,
      fontSizeBase: '16px',
      borderRadius: token('--radius') || '8px',
      spacingUnit: '4px',
    },
    rules: {
      '.Input': { borderColor: on(token('--input')) ?? '#e5e5e5', boxShadow: 'none' },
      '.Input:focus': { borderColor: on(token('--ring')) ?? '#000000', boxShadow: `0 0 0 1px ${on(token('--ring')) ?? '#000000'}` },
      '.Label': { fontWeight: '500' },
    },
  }
}
