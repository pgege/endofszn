import { formatMoney, Image, useCart, useCartActions, useCheckout, variantLabel } from '@endofszn/storefront-kit';
import { Link } from 'react-router';
import { Button } from './ui/button';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from './ui/sheet';

export function CartSheet() {
  const cart = useCart();
  const { adjust, remove } = useCartActions();
  const checkout = useCheckout();
  const currency = cart.currencyCode ?? 'USD';
  return (
    <Sheet open={cart.isOpen} onOpenChange={open => (open ? cart.open() : cart.close())}>
      <SheetContent className="flex w-full flex-col sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Your cart</SheetTitle>
          <SheetDescription>
            {cart.totalQuantity ? `${cart.totalQuantity} ${cart.totalQuantity === 1 ? 'item' : 'items'}` : 'Your cart is empty.'}
          </SheetDescription>
        </SheetHeader>
        <ul className="flex-1 divide-y overflow-y-auto px-4">
          {cart.lines.map(line => (
            <li key={line.id} className="flex gap-3 py-4">
              {line.featuredAsset ? (
                <Image
                  asset={line.featuredAsset}
                  alt=""
                  aspect={4 / 5}
                  widths={[120, 240]}
                  sizes="72px"
                  className="bg-muted w-18 rounded-md object-cover"
                />
              ) : null}
              <div className="flex flex-1 flex-col gap-1 text-sm">
                <Link to={`/products/${line.productVariant.product.slug}`} onClick={cart.close} className="font-medium">
                  {line.productVariant.product.name}
                </Link>
                {variantLabel(line) ? <span className="text-muted-foreground">{variantLabel(line)}</span> : null}
                <div className="mt-auto flex items-center gap-3">
                  <div className="flex items-center rounded-md border">
                    <button
                      type="button"
                      className="px-2.5 py-1"
                      aria-label={`One fewer ${line.productVariant.product.name}`}
                      disabled={line.quantity <= 1}
                      onClick={() => void adjust(line.id, line.quantity - 1)}
                    >
                      −
                    </button>
                    <span className="min-w-6 text-center" aria-label="Quantity">
                      {line.quantity}
                    </span>
                    <button
                      type="button"
                      className="px-2.5 py-1"
                      aria-label={`One more ${line.productVariant.product.name}`}
                      onClick={() => void adjust(line.id, line.quantity + 1)}
                    >
                      +
                    </button>
                  </div>
                  <button type="button" className="text-muted-foreground underline underline-offset-4" onClick={() => void remove(line.id)}>
                    Remove
                  </button>
                </div>
              </div>
              <span className="text-sm font-medium">{formatMoney(line.linePriceWithTax, currency)}</span>
            </li>
          ))}
        </ul>
        {cart.lines.length ? (
          <SheetFooter className="border-t">
            <div className="flex justify-between text-sm">
              <span>Subtotal</span>
              <span className="font-medium">{formatMoney(cart.subTotal, currency)}</span>
            </div>
            <Button size="lg" onClick={() => void checkout.start()} disabled={checkout.pending}>
              Checkout
            </Button>
            <Button variant="ghost" asChild onClick={cart.close}>
              <Link to="/cart">View cart</Link>
            </Button>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
