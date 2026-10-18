import { Seo, useContent } from '@endofszn/storefront-kit';
import { useParams } from 'react-router';

export default function ContentPage() {
  const { slug } = useParams();
  const { pages } = useContent();
  const page = pages.items.find(item => item.slug === slug);
  if (!page) {
    return (
      <section className="site py-24">
        <Seo title="Page not found" noindex />
        <h1 className="text-4xl">Page not found</h1>
      </section>
    );
  }
  return (
    <article className="site max-w-3xl py-12 md:py-16">
      <Seo title={page.title} description={page.body.slice(0, 160)} />
      <h1 className="text-4xl tracking-tight">{page.title}</h1>
      <div className="mt-8 space-y-4 leading-relaxed">
        {page.body.split(/\n{2,}/).map((paragraph, index) => (
          <p key={index} className="whitespace-pre-line">
            {paragraph}
          </p>
        ))}
      </div>
    </article>
  );
}
