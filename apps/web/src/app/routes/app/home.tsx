import { Search } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { useState } from 'react'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { useCollections, useProductSearch } from '@/features/catalog/api'
import { ProductGrid } from '@/features/catalog/components/product-grid'
import { useDebounce } from '@/hooks/use-debounce'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'

export default function HomePage() {
  const { store } = useStore()
  const [searchParams, setSearchParams] = useSearchParams()
  const collection = searchParams.get('collection')
  const [term, setTerm] = useState(searchParams.get('q') ?? '')
  const debouncedTerm = useDebounce(term.trim(), 300)
  const collections = useCollections()
  const search = useProductSearch(debouncedTerm, collection)

  const selectCollection = (slug: string | null) => {
    const next = new URLSearchParams(searchParams)
    if (slug) next.set('collection', slug)
    else next.delete('collection')
    setSearchParams(next, { replace: true })
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{store.name}</h1>
          <p className="text-muted-foreground mt-1">
            {search.data ? `${search.data.totalItems} product${search.data.totalItems === 1 ? '' : 's'}` : 'Loading the catalog'}
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="text-muted-foreground absolute left-3 top-1/2 size-4 -translate-y-1/2" />
          <Input
            value={term}
            onChange={event => setTerm(event.target.value)}
            placeholder="Search products"
            className="pl-9"
            aria-label="Search products"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {[{ slug: null, name: 'All' }, ...(collections.data ?? [])].map(item => (
          <button
            key={item.slug ?? 'all'}
            onClick={() => selectCollection(item.slug)}
            className={cn(
              'rounded-full border px-3 py-1 text-sm transition-colors',
              collection === item.slug ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-accent',
            )}
          >
            {item.name}
          </button>
        ))}
      </div>

      {search.error ? (
        <p className="text-destructive text-sm">{search.error.message}</p>
      ) : search.data && search.data.items.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No products found</EmptyTitle>
            <EmptyDescription>Try a different search or collection.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ProductGrid products={search.data?.items ?? []} isLoading={!search.data} />
      )}
    </div>
  )
}
