import { defineTool } from '@endofszn/service-kit';
import { z } from 'zod';

const paging = {
    take: z.number().int().min(1).max(20).default(10).describe('How many results to return, at most 20.'),
    skip: z.number().int().min(0).default(0).describe('Offset for the next page: the previous skip plus take.'),
};

export const searchProducts = defineTool({
    name: 'search_products',
    description:
        "Search this store's catalog. Call it whenever the shopper describes something they want, before recommending anything: never invent products, prices or stock. " +
        'Returns products with their price range and whether any variant is in stock, plus next_skip when more results exist. ' +
        'Sizes, colours and per-variant stock are not included: call get_product before suggesting or adding a specific variant. ' +
        'No results means nothing matched; broaden the query or drop a filter rather than guessing.',
    input: z.object({
        query: z.string().max(200).optional().describe('Free-text search, e.g. "black hoodie". Omit to browse.'),
        collection: z.string().max(100).optional().describe('A collection slug from list_collections, e.g. "tees".'),
        in_stock_only: z.boolean().default(true).describe('Only return products with at least one variant in stock.'),
        max_price: z.number().min(1).optional().describe('Maximum price in the store currency, e.g. 50.'),
        ...paging,
    }),
});

export const getProduct = defineTool({
    name: 'get_product',
    description:
        'Full details of one product: description and every variant with its options (size, colour), price and whether it is in stock. ' +
        'Use it to answer questions about sizes, colours or availability, and to find the variant_id that add_to_cart needs. ' +
        'Returns found: false when the slug does not exist in this store.',
    input: z.object({
        slug: z.string().min(1).max(200).describe('The product slug from search_products.'),
    }),
});

export const listCollections = defineTool({
    name: 'list_collections',
    description:
        "The store's collections (categories), with the slug search_products accepts as its collection filter. Use it when the shopper wants to browse a category.",
    input: z.object({}),
});

export const getCart = defineTool({
    name: 'get_cart',
    description:
        "The shopper's current cart: each line with its line_id, product, options, quantity and price, plus the subtotal. " +
        'The cart is shared with the store website, so it also shows items the shopper added there. An empty lines list means the cart is empty.',
    input: z.object({}),
});

export const addToCart = defineTool({
    name: 'add_to_cart',
    description:
        "Add a variant to the shopper's cart. Only call it once the shopper has confirmed the exact variant (size, colour) and quantity; take variant_id from get_product. " +
        'Returns the updated cart. If there is not enough stock, ok is false and message explains what is available. The shopper sees the change on the site immediately. ' +
        'Checkout happens on the website, not through you.',
    input: z.object({
        variant_id: z.string().min(1).describe('The variant_id from get_product.'),
        quantity: z.number().int().min(1).max(10).default(1),
    }),
});

export const updateCartLine = defineTool({
    name: 'update_cart_line',
    description:
        'Change the quantity of a line already in the cart; quantity 0 removes the line. Take line_id from get_cart. Confirm with the shopper before removing anything. Returns the updated cart.',
    input: z.object({
        line_id: z.string().min(1).describe('The line_id from get_cart.'),
        quantity: z.number().int().min(0).max(10).describe('The new quantity; 0 removes the line.'),
    }),
});

export const listOrders = defineTool({
    name: 'list_orders',
    description:
        "The shopper's placed orders in this store, newest first, with code, status, date and total. Use it for questions like 'where is my order'. Then call get_order with a code for details.",
    input: z.object({
        take: z.number().int().min(1).max(20).default(5).describe('How many orders to return, at most 20.'),
        skip: paging.skip,
    }),
});

export const getOrder = defineTool({
    name: 'get_order',
    description:
        'One placed order: its status, items, totals and shipment tracking. Only orders on the signed-in account are visible; found: false means no such order on this account.',
    input: z.object({
        code: z.string().min(1).max(50).describe('The order code from list_orders, e.g. "X7K2QF9P".'),
    }),
});
