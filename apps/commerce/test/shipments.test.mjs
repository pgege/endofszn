import assert from 'node:assert/strict';
import test from 'node:test';
import { carrierShown, trackingNumberShown, trackingUrlOf, CARRIERS } from '../src/plugins/shipments/tracking.ts';
import { SHIPMENT_EVENTS, shipmentComplete } from '../src/plugins/shipments/progress.ts';

test('a known carrier and a number make the carrier’s tracking link', () => {
  assert.equal(trackingUrlOf('Canada Post', ' 1234 5678 '), 'https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor=1234%205678');
  assert.equal(trackingUrlOf('UPS', '1Z999AA10123456784'), 'https://www.ups.com/track?tracknum=1Z999AA10123456784');
  assert.equal(carrierShown('Canada Post'), 'Canada Post');
  assert.equal(trackingNumberShown(' 1234 5678 '), '1234 5678');
});

test('a pasted tracking link is used as is; only http(s) links ever become links, anything else stays text', () => {
  assert.equal(trackingUrlOf('Other carrier', 'https://track.example.com/p/ABC'), 'https://track.example.com/p/ABC');
  assert.equal(trackingNumberShown('https://track.example.com/p/ABC'), null);
  assert.equal(trackingUrlOf('Other carrier', 'javascript:alert(1)'), null);
  assert.equal(trackingNumberShown('javascript:alert(1)'), 'javascript:alert(1)');
  assert.equal(trackingUrlOf('Canada Post', 'javascript:alert(1)'), 'https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor=javascript%3Aalert(1)');
});

test('no link without a number, or for carriers with no tracking page; "Other carrier" is not shown', () => {
  assert.equal(trackingUrlOf('Canada Post', ''), null);
  assert.equal(trackingUrlOf('Delivered by the store', '42'), null);
  assert.equal(trackingUrlOf('Other carrier', 'ABC123'), null);
  assert.equal(carrierShown('Other carrier'), null);
  assert.equal(carrierShown('Delivered by the store'), 'Delivered by the store');
  assert.equal(carrierShown('  '), null);
  assert.equal(new Set(CARRIERS.map(carrier => carrier.name)).size, CARRIERS.length, 'carrier names are unique: the fulfilment keeps the name');
});

const lines = [
  { id: 1, quantity: 2 },
  { id: 2, quantity: 1 },
  { id: 3, quantity: 0 },
];

test('an order is completely shipped only when every line’s quantity has gone out', () => {
  const first = { state: 'Shipped', lines: [{ orderLineId: 1, quantity: 2 }] };
  const second = { state: 'Pending', lines: [{ orderLineId: 2, quantity: 1 }] };
  assert.equal(shipmentComplete(lines, [first, second], SHIPMENT_EVENTS.Shipped.reached), false);
  assert.equal(shipmentComplete(lines, [first, { ...second, state: 'Shipped' }], SHIPMENT_EVENTS.Shipped.reached), true);
  assert.equal(shipmentComplete(lines, [{ ...first, state: 'Delivered' }, { ...second, state: 'Shipped' }], SHIPMENT_EVENTS.Shipped.reached), true);
});

test('delivered counts only delivered shipments, and cancelled ones never count', () => {
  const shipments = [
    { state: 'Delivered', lines: [{ orderLineId: 1, quantity: 2 }] },
    { state: 'Shipped', lines: [{ orderLineId: 2, quantity: 1 }] },
  ];
  assert.equal(shipmentComplete(lines, shipments, SHIPMENT_EVENTS.Delivered.reached), false);
  assert.equal(shipmentComplete(lines, [shipments[0], { state: 'Cancelled', lines: [{ orderLineId: 2, quantity: 1 }] }], SHIPMENT_EVENTS.Shipped.reached), false);
});
