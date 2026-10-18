import { Catalog } from '@/features/catalog/components/catalog'
import { useStore } from '@/lib/store'

export default function HomePage() {
  const { store } = useStore()
  return <Catalog heading={store.name} />
}
