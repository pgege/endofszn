import { useQuery } from '@tanstack/react-query'
import { useStore } from '@/lib/store'

export type StoreBrand = {
  logo: { preview: string } | null
  primary: string | null
  accent: string | null
  headingFont: string | null
  bodyFont: string | null
  radius: string | null
}

const STOREFRONT_BRAND = `
  query StorefrontBrand {
    storefrontBrand { logo { preview } primary accent headingFont bodyFont radius }
  }
`

export function useBrand() {
  const { shop, store } = useStore()
  return useQuery({
    queryKey: ['brand', store.token],
    queryFn: async () => (await shop<{ storefrontBrand: StoreBrand }>(STOREFRONT_BRAND)).storefrontBrand,
    staleTime: 60_000,
  }).data
}
