import { useEffect } from 'react'
import { useAuthConfig } from '@/lib/accounts'
import { SELECT_MODE, useDesign } from '../api'

const SELECTABLE = '[data-section-id], [data-design-part]'

export function DesignSelection() {
  const { adminOrigin } = useAuthConfig()
  const { preview } = useDesign()
  const active = SELECT_MODE && preview

  useEffect(() => {
    if (!active) return
    const root = document.documentElement
    root.setAttribute('data-design-select', '')
    const onClick = (event: MouseEvent) => {
      const target = (event.target as Element | null)?.closest<HTMLElement>(SELECTABLE)
      if (!target) return
      event.preventDefault()
      event.stopPropagation()
      document.querySelectorAll('[data-design-selected]').forEach(element => element.removeAttribute('data-design-selected'))
      target.setAttribute('data-design-selected', '')
      const part = target.dataset.designPart
      window.parent.postMessage(
        {
          type: 'endofszn:design-select',
          area: part ?? target.dataset.designArea ?? 'home',
          sectionId: part ?? target.dataset.sectionId,
          sectionType: part ?? target.dataset.sectionType,
        },
        adminOrigin,
      )
    }
    document.addEventListener('click', onClick, true)
    window.parent.postMessage({ type: 'endofszn:design-ready' }, adminOrigin)
    return () => {
      document.removeEventListener('click', onClick, true)
      root.removeAttribute('data-design-select')
    }
  }, [active, adminOrigin])

  return null
}
