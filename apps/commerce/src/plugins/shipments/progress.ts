type Id = string | number;

/** The shipment events, by the state a fulfilment reaches, and the states that count as having got that far. */
export const SHIPMENT_EVENTS = {
    Shipped: { type: 'order.shipped', reached: ['Shipped', 'Delivered'] },
    Delivered: { type: 'order.delivered', reached: ['Delivered'] },
} as const;
export type ShipmentEventType = (typeof SHIPMENT_EVENTS)[keyof typeof SHIPMENT_EVENTS]['type'];

/**
 * Whether every line of the order has been shipped (or delivered) in full: the quantities in the order's fulfilments
 * that reached one of the given states, against each line's quantity. Cancelled lines (quantity 0) count as done.
 */
export function shipmentComplete(
    lines: Array<{ id: Id; quantity: number }>,
    fulfillments: Array<{ state: string; lines: Array<{ orderLineId: Id; quantity: number }> }>,
    reached: readonly string[],
): boolean {
    const sent = new Map<string, number>();
    for (const fulfillment of fulfillments) {
        if (!reached.includes(fulfillment.state)) continue;
        for (const line of fulfillment.lines) sent.set(String(line.orderLineId), (sent.get(String(line.orderLineId)) ?? 0) + line.quantity);
    }
    return lines.every(line => (sent.get(String(line.id)) ?? 0) >= line.quantity);
}
