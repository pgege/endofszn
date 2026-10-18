import { ContentImage, ContentLink, Text } from '@endofszn/storefront-kit';

export function HeroSplit() {
  return (
    <section className="site grid items-center gap-10 py-12 md:grid-cols-2 md:py-20">
      <div>
        <Text field="hero.eyebrow" as="p" className="text-highlight text-sm font-semibold tracking-wide uppercase" />
        <Text field="hero.headline" as="h1" className="mt-3 text-5xl tracking-tight md:text-6xl" />
        <Text field="hero.body" as="p" className="text-muted-foreground mt-5 max-w-md text-lg" />
        <ContentLink
          field="hero.button"
          className="bg-primary text-primary-foreground mt-8 inline-flex rounded-md px-6 py-3 text-sm font-medium"
        />
      </div>
      <ContentImage
        field="hero.image"
        priority
        aspect={4 / 5}
        sizes="(min-width: 768px) 50vw, 100vw"
        className="bg-muted aspect-[4/5] w-full rounded-xl object-cover"
      />
    </section>
  );
}
