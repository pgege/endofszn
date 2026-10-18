import { Picture } from '@endofszn/storefront-kit';

export type Look = { src: string; alt: string; caption?: string };

const LOOKS: Look[] = [];

export function Lookbook({ looks = LOOKS }: { looks?: Look[] }) {
  if (!looks.length) return null;
  return (
    <section className="site py-16">
      <h2 className="text-2xl tracking-tight md:text-3xl">Lookbook</h2>
      <ul className="mt-8 grid auto-rows-[14rem] grid-cols-2 gap-3 md:auto-rows-[18rem] md:grid-cols-4">
        {looks.map((look, index) => (
          <li key={`${index}-${look.src}`} className={index % 3 === 0 ? 'col-span-2 row-span-2' : ''}>
            <figure className="relative h-full overflow-hidden rounded-lg">
              <Picture src={look.src} alt={look.alt} sizes="(min-width: 768px) 50vw, 100vw" className="h-full w-full object-cover" />
              {look.caption ? (
                <figcaption className="absolute bottom-3 left-3 rounded bg-black/60 px-2 py-1 text-xs text-white">{look.caption}</figcaption>
              ) : null}
            </figure>
          </li>
        ))}
      </ul>
    </section>
  );
}
