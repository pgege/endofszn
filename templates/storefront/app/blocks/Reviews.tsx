import { Text, useContent } from '@endofszn/storefront-kit';

export function Reviews() {
  const { reviews } = useContent();
  const items = reviews.items.filter(item => item.quote && item.name);
  if (!items.length) return null;
  return (
    <section className="site py-16">
      <Text field="reviews.heading" as="h2" className="text-2xl tracking-tight md:text-3xl" />
      <ul className="mt-8 grid gap-6 md:grid-cols-3">
        {items.map(item => (
          <li key={`${item.name}-${item.quote.slice(0, 20)}`} className="rounded-xl border p-6">
            <blockquote className="text-lg leading-relaxed">“{item.quote}”</blockquote>
            <p className="text-muted-foreground mt-4 text-sm">{item.name}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
