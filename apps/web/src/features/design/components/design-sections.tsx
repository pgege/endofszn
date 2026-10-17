import { Section, SectionOf, SectionType } from '@endofszn/storefront-design'
import { ComponentType } from 'react'
import { useStore } from '@/lib/store'
import { CatalogSection } from '../sections/catalog'
import { CollectionListSection } from '../sections/collection-list'
import { FeaturedCollectionSection } from '../sections/featured-collection'
import { HeroSection } from '../sections/hero'
import { ImageWithTextSection } from '../sections/image-with-text'
import { RichTextSection } from '../sections/rich-text'

type SectionProps<T extends SectionType> = { section: SectionOf<T>; title: boolean }

const RENDERERS: { [T in SectionType]: ComponentType<SectionProps<T>> } = {
  hero: HeroSection,
  'featured-collection': FeaturedCollectionSection,
  'collection-list': CollectionListSection,
  'image-with-text': ImageWithTextSection,
  'rich-text': RichTextSection,
  catalog: CatalogSection,
}

const TITLE_SECTIONS = new Set<SectionType>(['hero', 'catalog'])

export function DesignSections({ sections, area, titled = false }: { sections: Section[]; area: string; titled?: boolean }) {
  const { store } = useStore()
  const titleIndex = titled && sections[0] && TITLE_SECTIONS.has(sections[0].type) ? 0 : -1

  return (
    <div className="space-y-16">
      {titled && titleIndex === -1 && <h1 className="sr-only">{store.name}</h1>}
      {sections.map((section, index) => {
        const Render = RENDERERS[section.type] as ComponentType<SectionProps<SectionType>>
        return (
          <section key={section.id} data-section-id={section.id} data-section-type={section.type} data-design-area={area}>
            <Render section={section} title={index === titleIndex} />
          </section>
        )
      })}
    </div>
  )
}
