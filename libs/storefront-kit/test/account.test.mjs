import assert from 'node:assert/strict';
import test from 'node:test';

// Config comes from the environment outside a browser; set it before the kit reads it.
process.env.ENDOFSZN_STORE = 'harbor-goods';
process.env.ENDOFSZN_CHANNEL_TOKEN = 'harbor-token';
process.env.ENDOFSZN_SHOP_API = 'https://shop.example.com/shop-api';
process.env.ENDOFSZN_CHECKOUT_ORIGIN = 'https://checkout.example.com';
const { findOrderUrl, loadShopper, ordersUrl } = await import('../dist/index.js');

test('order pages are EndofSzn’s on the checkout host, and a guest is sent to Find my order', async () => {
  assert.equal(findOrderUrl(), 'https://checkout.example.com/harbor-goods/orders/find');
  const asked = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    asked.push(body.query.match(/(query|mutation) (\w+)/)[2]);
    if (body.query.includes('KitShopper')) return Response.json({ data: { activeCustomer: null } });
    return Response.json({ data: { createOrdersLink: { url: `https://checkout.example.com/harbor-goods/c/one-time?back=${body.variables.returnUrl}` } } });
  };
  assert.equal(await ordersUrl('https://harbor-goods.example.com/'), 'https://checkout.example.com/harbor-goods/orders/find');
  assert.deepEqual(asked, ['KitShopper']);
  assert.equal(await loadShopper(), null, 'the answer is kept for the page');
  assert.equal(asked.length, 1);
});
