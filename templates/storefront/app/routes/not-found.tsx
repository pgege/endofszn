import { Seo } from '@endofszn/storefront-kit';
import { Link } from 'react-router';

export default function NotFound() {
  return (
    <section className="site py-24">
      <Seo title="Page not found" noindex />
      <h1 className="text-4xl tracking-tight">Page not found</h1>
      <p className="text-muted-foreground mt-4">
        <Link to="/" className="text-foreground underline underline-offset-4">
          Back to the shop
        </Link>
      </p>
    </section>
  );
}
