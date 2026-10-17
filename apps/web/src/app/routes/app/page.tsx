import { useParams } from 'react-router-dom'
import { Skeleton } from '@/components/ui/skeleton'
import { useDesign } from '@/features/design/api'
import { DesignSections } from '@/features/design/components/design-sections'

export default function ContentPage() {
  const { slug } = useParams()
  const { design, isLoading } = useDesign()
  const page = design.pages.find(item => item.slug === slug)

  if (isLoading) {
    return <Skeleton className="h-9 w-1/3" />
  }
  if (!page) {
    return (
      <div data-not-found className="py-16 text-center">
        <h1 className="text-2xl font-semibold">This page doesn’t exist</h1>
        <p className="text-muted-foreground mt-2">It may have moved. Try the shop instead.</p>
      </div>
    )
  }
  return (
    <div className="space-y-10">
      <h1 className="mx-auto max-w-2xl text-3xl font-bold tracking-tight text-balance">{page.title}</h1>
      <DesignSections sections={page.sections} area={`page:${page.slug}`} />
    </div>
  )
}
