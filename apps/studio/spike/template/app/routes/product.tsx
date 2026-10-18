import type { Route } from './+types/product';

export function loader({ params }: Route.LoaderArgs) {
  return { name: params.slug.replace(/-/g, ' '), price: '$38.00' };
}

export default function Product({ loaderData }: Route.ComponentProps) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-semibold capitalize">{loaderData.name}</h1>
      <p className="mt-2 text-lg">{loaderData.price}</p>
      <button type="button" className="mt-6 rounded-md bg-black px-5 py-3 text-white">
        Add to cart
      </button>
    </main>
  );
}
