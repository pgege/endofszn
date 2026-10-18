import { ContentImage, ContentLink, Text } from '@endofszn/storefront-kit';

export function HeroFullBleed() {
  return (
    <section className="bg-inverse relative isolate flex min-h-[80svh] items-end overflow-hidden">
      <ContentImage field="hero.image" priority sizes="100vw" className="absolute inset-0 -z-10 h-full w-full object-cover" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
      <div className="site pb-16 text-white md:pb-24">
        <Text field="hero.eyebrow" as="p" className="text-sm font-medium tracking-widest uppercase" />
        <Text field="hero.headline" as="h1" className="text-display mt-3 max-w-4xl" />
        <ContentLink field="hero.button" className="mt-8 inline-flex rounded-full bg-white px-7 py-3 text-sm font-medium text-black" />
      </div>
    </section>
  );
}
