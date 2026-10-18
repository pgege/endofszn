import { ContentLink, Text } from '@endofszn/storefront-kit';

export function Hero() {
  return (
    <section className="bg-inverse text-inverse-foreground">
      <div className="site py-24 md:py-32">
        <Text field="hero.eyebrow" as="p" className="text-sm font-medium tracking-widest uppercase opacity-70" />
        <Text field="hero.headline" as="h1" className="mt-4 max-w-4xl text-4xl tracking-tight md:text-6xl" />
        <Text field="hero.body" as="p" className="mt-6 max-w-xl text-lg opacity-80" />
        <ContentLink
          field="hero.button"
          className="bg-inverse-foreground text-inverse mt-10 inline-flex rounded-md px-6 py-3 text-sm font-medium"
        />
      </div>
    </section>
  );
}
