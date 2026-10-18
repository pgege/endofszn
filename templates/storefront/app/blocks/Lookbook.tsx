import { Image, Text, useContent } from '@endofszn/storefront-kit';

export function Lookbook() {
  const { lookbook } = useContent();
  const items = lookbook.items.filter(item => item.image.preview);
  if (!items.length) return null;
  return (
    <section className="site py-16">
      <Text field="lookbook.heading" as="h2" className="text-2xl tracking-tight md:text-3xl" />
      <ul className="mt-8 grid auto-rows-[14rem] grid-cols-2 gap-3 md:auto-rows-[18rem] md:grid-cols-4">
        {items.map((item, index) => (
          <li key={`${index}-${item.image.preview}`} className={index % 3 === 0 ? 'col-span-2 row-span-2' : ''}>
            <figure className="relative h-full overflow-hidden rounded-lg">
              <Image
                asset={{ preview: item.image.preview as string, focalPoint: item.image.focalPoint }}
                alt={item.image.alt}
                sizes="(min-width: 768px) 50vw, 100vw"
                className="h-full w-full object-cover"
              />
              {item.caption ? (
                <figcaption className="absolute bottom-3 left-3 rounded bg-black/60 px-2 py-1 text-xs text-white">
                  {item.caption}
                </figcaption>
              ) : null}
            </figure>
          </li>
        ))}
      </ul>
    </section>
  );
}
