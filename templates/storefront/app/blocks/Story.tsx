import { Picture } from '@endofszn/storefront-kit';

export function Story() {
  return (
    <section className="bg-muted">
      <div className="site grid items-center gap-10 py-16 md:grid-cols-2 md:py-24">
        <Picture src="" alt="" aspect={1} sizes="(min-width: 768px) 50vw, 100vw" className="aspect-square w-full rounded-xl object-cover" />
        <div>
          <h2 className="text-3xl tracking-tight md:text-4xl">Our story</h2>
          <p className="text-muted-foreground mt-5 text-lg leading-relaxed">Who makes the goods, where, and why it matters.</p>
        </div>
      </div>
    </section>
  );
}
