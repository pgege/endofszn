import { useTheme } from 'next-themes'
import { useLayoutEffect } from 'react'
import { useDesign } from '../api'
import { fixedScheme, themeVariables } from '../theme'

export function DesignTheme() {
  const { design, live } = useDesign()
  const { resolvedTheme } = useTheme()
  const tokens = live ? design.tokens : null
  const scheme = tokens ? fixedScheme(tokens) : null
  const dark = scheme ? scheme === 'dark' : resolvedTheme === 'dark'

  useLayoutEffect(() => {
    if (!tokens) return
    const root = document.documentElement
    const vars = themeVariables(tokens, dark)
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
    const wasDark = root.classList.contains('dark')
    if (scheme) {
      root.classList.toggle('dark', scheme === 'dark')
      root.style.colorScheme = scheme
    }
    return () => {
      for (const name of Object.keys(vars)) root.style.removeProperty(name)
      if (scheme) {
        root.classList.toggle('dark', wasDark)
        root.style.removeProperty('color-scheme')
      }
    }
  }, [tokens, dark, scheme])

  return null
}
