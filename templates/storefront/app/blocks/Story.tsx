import { ContentImage, Text, useContent } from '@endofszn/storefront-kit';

export function Story() {
  const { story } = useContent();
  if (!story.show || !story.body) return null;
  return (
    <section className="bg-muted">
      <div className="site grid items-center gap-10 py-16 md:grid-cols-2 md:py-24">
        <ContentImage
          field="story.image"
          aspect={1}
          sizes="(min-width: 768px) 50vw, 100vw"
          className="aspect-square w-full rounded-xl object-cover"
        />
        <div>
          <Text field="story.heading" as="h2" className="text-3xl tracking-tight md:text-4xl" />
          <Text field="story.body" as="p" className="text-muted-foreground mt-5 text-lg leading-relaxed whitespace-pre-line" />
        </div>
      </div>
    </section>
  );
}
