import { useTheme } from 'next-themes'
import { useLayoutEffect } from 'react'
import { useBrand } from '../api'
import { themeVariables } from '../theme'

export function BrandTheme() {
  const brand = useBrand()
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === 'dark'

  useLayoutEffect(() => {
    if (!brand) return
    const root = document.documentElement
    const vars = themeVariables(brand, dark)
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
    return () => {
      for (const name of Object.keys(vars)) root.style.removeProperty(name)
    }
  }, [brand, dark])

  return null
}
