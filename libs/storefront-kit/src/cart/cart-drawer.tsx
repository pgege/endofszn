import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { useCheckout } from '../checkout/use-checkout.js';
import { Image } from '../image/image.js';
import { formatMoney } from '../shop/format.js';
import { useCart, useCartActions, variantLabel } from './hooks.js';

export type CartDrawerClassNames = Partial<Record<'dialog' | 'panel' | 'header' | 'title' | 'close' | 'lines' | 'line' | 'image' | 'empty' | 'footer' | 'total' | 'checkout', string>>;

export function CartDrawer({ classNames = {}, title = 'Your cart', emptyText = 'Your cart is empty.', checkoutLabel = 'Checkout' }: { classNames?: CartDrawerClassNames; title?: string; emptyText?: string; checkoutLabel?: string }) {
  const cart = useCart();
  const { adjust, remove } = useCartActions();
  const checkout = useCheckout();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (cart.isOpen && !element.open) element.showModal();
    if (!cart.isOpen && element.open) element.close();
  }, [cart.isOpen]);

  return (
    <dialog ref={dialog} aria-label={title} onClose={cart.close} className={classNames.dialog}>
      <div className={classNames.panel}>
        <div className={classNames.header}>
          <h2 className={classNames.title}>{title}</h2>
          <button type="button" onClick={cart.close} className={classNames.close} aria-label="Close cart">
            ×
          </button>
        </div>
        {cart.lines.length === 0 ? (
          <p className={classNames.empty}>{emptyText}</p>
        ) : (
          <ul className={classNames.lines}>
            {cart.lines.map(line => (
              <li key={line.id} className={classNames.line}>
                {line.featuredAsset ? <Image asset={line.featuredAsset} alt="" widths={[96, 192]} sizes="96px" className={classNames.image} /> : null}
                <div>
                  <Link to={`/products/${line.productVariant.product.slug}`} onClick={cart.close}>
                    {line.productVariant.product.name}
                  </Link>
                  {variantLabel(line) ? <p>{variantLabel(line)}</p> : null}
                  <p>{formatMoney(line.linePriceWithTax, cart.currencyCode ?? 'USD')}</p>
                  <div>
                    <button type="button" aria-label={`One fewer ${line.productVariant.product.name}`} onClick={() => void adjust(line.id, line.quantity - 1)} disabled={line.quantity <= 1}>
                      −
                    </button>
                    <span aria-label="Quantity">{line.quantity}</span>
                    <button type="button" aria-label={`One more ${line.productVariant.product.name}`} onClick={() => void adjust(line.id, line.quantity + 1)}>
                      +
                    </button>
                    <button type="button" onClick={() => void remove(line.id)}>
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {cart.lines.length > 0 ? (
          <div className={classNames.footer}>
            <p className={classNames.total}>Subtotal {formatMoney(cart.subTotal, cart.currencyCode ?? 'USD')}</p>
            <button type="button" className={classNames.checkout} onClick={() => void checkout.start()} disabled={checkout.pending}>
              {checkoutLabel}
            </button>
          </div>
        ) : null}
      </div>
    </dialog>
  );
}
