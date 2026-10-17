import { catalogSettings, SectionOf } from '@endofszn/storefront-design'
import { Catalog } from '@/features/catalog/components/catalog'
import { useStore } from '@/lib/store'

export const schema = catalogSettings

export function CatalogSection({ section, title }: { section: SectionOf<'catalog'>; title: boolean }) {
  const { store } = useStore()
  const { heading, search, collectionFilter } = section.settings
  return <Catalog heading={heading || store.name} title={title} search={search} collectionFilter={collectionFilter} />
}
