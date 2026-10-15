import { ProductVariantPrice } from '@vendure/core';
import { EntitySubscriberInterface, EventSubscriber, UpdateEvent } from 'typeorm';

const KEEP_MS = 60_000;
const previous = new Map<string, { price: number; at: number }>();

export function takePreviousPrice(priceId: unknown): number | undefined {
    const key = String(priceId);
    const found = previous.get(key);
    previous.delete(key);
    return found?.price;
}

@EventSubscriber()
export class PreviousPricesSubscriber implements EntitySubscriberInterface<ProductVariantPrice> {
    listenTo() {
        return ProductVariantPrice;
    }

    beforeUpdate(event: UpdateEvent<ProductVariantPrice>): void {
        const id = event.databaseEntity?.id ?? (event.entity as ProductVariantPrice | undefined)?.id;
        const price = event.databaseEntity?.price;
        if (id == null || price == null) {
            return;
        }
        const now = Date.now();
        for (const [key, value] of previous) {
            if (now - value.at > KEEP_MS) previous.delete(key);
        }
        previous.set(String(id), { price, at: now });
    }
}
