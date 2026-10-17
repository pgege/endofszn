import { imageWithTextSettings, SectionOf } from '@endofszn/storefront-design'
import { Button } from '@/components/ui/button'
import { assetAt, assetSrcSet } from '@/features/catalog/api'
import { ProductImage } from '@/features/catalog/components/product-card'
import { cn } from '@/lib/utils'
import { useDesign } from '../api'
import { DesignLink } from '../components/design-link'

export const schema = imageWithTextSettings

export function ImageWithTextSection({ section, title }: { section: SectionOf<'image-with-text'>; title: boolean }) {
  const { asset } = useDesign()
  const { image, imageAlt, heading, text, buttonLabel, buttonLink, imagePosition } = section.settings
  const picture = asset(image)
  const Heading = title ? 'h1' : 'h2'

  return (
    <div className="grid items-center gap-8 md:grid-cols-2 md:gap-12">
      <div className={cn(imagePosition === 'right' && 'md:order-last')}>
        {picture ? (
          <img
            src={assetAt(picture.preview, 1000)}
            srcSet={assetSrcSet(picture.preview, [600, 1000, 1400])}
            sizes="(min-width: 768px) 50vw, 100vw"
            alt={imageAlt ?? ''}
            loading="lazy"
            width={picture.width}
            height={picture.height}
            className="aspect-[4/3] w-full rounded-xl object-cover"
          />
        ) : (
          <ProductImage alt="" className="aspect-[4/3] w-full rounded-xl" />
        )}
      </div>
      <div className="flex flex-col items-start gap-4">
        <Heading className="text-3xl font-semibold tracking-tight text-balance">{heading}</Heading>
        {text && <p className="text-muted-foreground text-lg leading-relaxed text-pretty">{text}</p>}
        {buttonLabel && buttonLink && (
          <Button asChild variant="outline" size="lg" className="mt-2">
            <DesignLink href={buttonLink}>{buttonLabel}</DesignLink>
          </Button>
        )}
      </div>
    </div>
  )
}
