import { heroSettings, SectionOf } from '@endofszn/storefront-design'
import { Button } from '@/components/ui/button'
import { assetAt, assetSrcSet } from '@/features/catalog/api'
import { cn } from '@/lib/utils'
import { useDesign } from '../api'
import { DesignLink } from '../components/design-link'

export const schema = heroSettings

export function HeroSection({ section, title }: { section: SectionOf<'hero'>; title: boolean }) {
  const { asset } = useDesign()
  const { heading, text, image, buttonLabel, buttonLink, align } = section.settings
  const picture = asset(image)
  const Heading = title ? 'h1' : 'h2'
  const focus = picture?.focalPoint ? `${picture.focalPoint.x * 100}% ${picture.focalPoint.y * 100}%` : undefined

  return (
    <div className={cn('relative isolate overflow-hidden rounded-xl', picture ? 'text-white' : 'bg-muted')}>
      {picture && (
        <>
          <img
            src={assetAt(picture.preview, 1600)}
            srcSet={assetSrcSet(picture.preview, [800, 1200, 1600, 2400])}
            sizes="(min-width: 1400px) 1400px, 100vw"
            alt=""
            fetchPriority={title ? 'high' : undefined}
            loading={title ? 'eager' : 'lazy'}
            className="absolute inset-0 -z-10 h-full w-full object-cover"
            style={{ objectPosition: focus }}
          />
          <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/70 via-black/40 to-black/20" aria-hidden />
        </>
      )}
      <div
        className={cn(
          'flex min-h-[20rem] flex-col justify-center gap-4 px-6 py-16 sm:min-h-[26rem] sm:px-12',
          align === 'center' ? 'items-center text-center' : 'items-start text-left',
        )}
      >
        <Heading className="max-w-3xl text-4xl font-bold tracking-tight text-balance sm:text-5xl">{heading}</Heading>
        {text && <p className={cn('max-w-xl text-lg text-pretty', !picture && 'text-muted-foreground')}>{text}</p>}
        {buttonLabel && buttonLink && (
          <Button asChild size="lg" className="mt-2">
            <DesignLink href={buttonLink}>{buttonLabel}</DesignLink>
          </Button>
        )}
      </div>
    </div>
  )
}
