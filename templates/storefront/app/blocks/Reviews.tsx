export type Review = { quote: string; name: string };

const REVIEWS: Review[] = [];

export function Reviews({ items = REVIEWS }: { items?: Review[] }) {
  if (!items.length) return null;
  return (
    <section className="site py-16">
      <h2 className="text-2xl tracking-tight md:text-3xl">What shoppers say</h2>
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
