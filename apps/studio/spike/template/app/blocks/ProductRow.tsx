import { Link } from 'react-router';

type Product = { slug: string; name: string; price: string };

export function ProductRow({ title, products }: { title: string; products: Product[] }) {
  return (
    <section className="mx-auto max-w-5xl px-6 py-16">
      <h2 className="text-2xl font-semibold">{title}</h2>
      <ul className="mt-6 grid grid-cols-2 gap-6 md:grid-cols-4">
        {products.map(product => (
          <li key={product.slug}>
            <Link to={`/products/${product.slug}`} className="block">
              {product.name}, {product.price}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
