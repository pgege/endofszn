import { formatMoney, Image, Seo, useCart, useCartActions, useCheckout, variantLabel } from '@endofszn/storefront-kit';
import { Link } from 'react-router';
import { Button } from '../components/ui/button';

export default function CartPage() {
  const cart = useCart();
  const { adjust, remove } = useCartActions();
  const checkout = useCheckout();
  const currency = cart.currencyCode ?? 'USD';
  return (
    <section className="site max-w-3xl py-12 md:py-16">
      <Seo title="Cart" noindex />
      <h1 className="text-4xl tracking-tight">Cart</h1>
      {cart.lines.length === 0 ? (
        <p className="text-muted-foreground mt-6">
          Your cart is empty.{' '}
          <Link to="/collections/all" className="text-foreground underline underline-offset-4">
            Keep shopping
          </Link>
        </p>
      ) : (
        <>
          <ul className="mt-8 divide-y">
            {cart.lines.map(line => (
              <li key={line.id} className="flex gap-4 py-5">
                {line.featuredAsset ? (
                  <Image
                    asset={line.featuredAsset}
                    alt=""
                    aspect={4 / 5}
                    widths={[160, 320]}
                    sizes="96px"
                    className="bg-muted w-24 rounded-md object-cover"
                  />
                ) : (
                  <div className="bg-muted aspect-[4/5] w-24 rounded-md" />
                )}
                <div className="flex flex-1 flex-col gap-1">
                  <Link to={`/products/${line.productVariant.product.slug}`} className="font-medium">
                    {line.productVariant.product.name}
                  </Link>
                  {variantLabel(line) ? <p className="text-muted-foreground text-sm">{variantLabel(line)}</p> : null}
                  <div className="mt-auto flex items-center gap-3">
                    <div className="flex items-center rounded-md border">
                      <button
                        type="button"
                        className="px-3 py-1"
                        aria-label={`One fewer ${line.productVariant.product.name}`}
                        disabled={line.quantity <= 1}
                        onClick={() => void adjust(line.id, line.quantity - 1)}
                      >
                        −
                      </button>
                      <span className="min-w-8 text-center text-sm" aria-label="Quantity">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        className="px-3 py-1"
                        aria-label={`One more ${line.productVariant.product.name}`}
                        onClick={() => void adjust(line.id, line.quantity + 1)}
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      className="text-muted-foreground text-sm underline underline-offset-4"
                      onClick={() => void remove(line.id)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <p className="font-medium">{formatMoney(line.linePriceWithTax, currency)}</p>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex items-center justify-between border-t pt-6">
            <p className="text-lg">Subtotal</p>
            <p className="text-lg font-medium">{formatMoney(cart.subTotal, currency)}</p>
          </div>
          <Button size="lg" className="mt-6 w-full" onClick={() => void checkout.start()} disabled={checkout.pending}>
            Checkout
          </Button>
        </>
      )}
    </section>
  );
}
