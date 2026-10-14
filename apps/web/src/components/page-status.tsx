import { ReactNode } from 'react'

export function PageSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
    </div>
  )
}

export function PageMessage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-4 text-center">
      <p className="text-lg font-medium">{title}</p>
      {children}
    </div>
  )
}
