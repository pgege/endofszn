import {
  clientLoaderFor,
  formatMoney,
  Image,
  plainText,
  ProductJsonLd,
  RichText,
  Seo,
  shop,
  useAddToCart,
  useTrack,
} from '@endofszn/storefront-kit';
import { useMemo, useState } from 'react';
import { Button } from '../components/ui/button';
import NotFound from './not-found';
import type { Route } from './+types/products.$slug';

// A missing product renders "not found" rather than throwing: the build prerenders a placeholder product page when the
// store has none yet, and a thrown 404 would stop the build.
async function load({ params }: Route.LoaderArgs) {
  return { product: await shop.product(params.slug) };
}

export const loader = load;
export const clientLoader = clientLoaderFor(load);

export default function ProductPage({ loaderData }: Route.ComponentProps) {
  const { product } = loaderData;
  if (!product) return <NotFound />;
  return <ProductDetail product={product} />;
}

function ProductDetail({ product }: { product: NonNullable<Route.ComponentProps['loaderData']['product']> }) {
  const { add, pending, error } = useAddToCart();
  const [selected, setSelected] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      product.optionGroups.map(group => [group.id, product.variants[0]?.options.find(option => option.groupId === group.id)?.id ?? '']),
    ),
  );
  const variant = useMemo(
    () =>
      product.variants.find(candidate => candidate.options.every(option => selected[option.groupId] === option.id)) ?? product.variants[0],
    [product.variants, selected],
  );
  const images = [product.featuredAsset, ...product.assets.filter(asset => asset.id !== product.featuredAsset?.id)].filter(
    asset => !!asset,
  );
  const soldOut = !variant || variant.stockLevel === 'OUT_OF_STOCK';
  useTrack('product_view', true, product.id, product.id);

  return (
    <>
      <Seo title={product.name} description={plainText(product.description).slice(0, 160)} image={product.featuredAsset} />
      <ProductJsonLd product={product} />
      <section className="site grid gap-10 py-10 md:grid-cols-2 md:py-16">
        <div className="grid gap-3">
          {images.length ? (
            images.map((asset, index) => (
              <Image
                key={asset.id ?? asset.preview}
                asset={asset}
                alt={index === 0 ? product.name : ''}
                aspect={4 / 5}
                sizes="(min-width: 768px) 50vw, 100vw"
                priority={index === 0}
                className="bg-muted w-full rounded-lg object-cover"
              />
            ))
          ) : (
            <div className="bg-muted aspect-[4/5] w-full rounded-lg" />
          )}
        </div>
        <div className="md:sticky md:top-24 md:self-start">
          <h1 className="text-3xl tracking-tight md:text-4xl">{product.name}</h1>
          {variant ? <p className="mt-3 text-xl">{formatMoney(variant.priceWithTax, variant.currencyCode)}</p> : null}
          {product.optionGroups.map(group => (
            <fieldset key={group.id} className="mt-6">
              <legend className="text-sm font-medium">{group.name}</legend>
              <div role="radiogroup" aria-label={group.name} className="mt-2 flex flex-wrap gap-2">
                {group.options.map(option => {
                  const checked = selected[group.id] === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      onClick={() => setSelected(current => ({ ...current, [group.id]: option.id }))}
                      className={`min-w-12 rounded-md border px-4 py-2 text-sm ${checked ? 'border-foreground bg-foreground text-background' : 'border-input hover:border-foreground'}`}
                    >
                      {option.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
          <Button
            size="lg"
            className="mt-8 w-full"
            disabled={soldOut || pending}
            onClick={() => variant && void add(variant.id, 1, product.id)}
          >
            {soldOut ? 'Sold out' : pending ? 'Adding…' : 'Add to cart'}
          </Button>
          {error ? (
            <p role="alert" className="text-destructive mt-3 text-sm">
              {error}
            </p>
          ) : null}
          {product.description ? (
            <RichText html={product.description} className="text-muted-foreground mt-8 space-y-3 leading-relaxed" />
          ) : null}
        </div>
      </section>
    </>
  );
}
