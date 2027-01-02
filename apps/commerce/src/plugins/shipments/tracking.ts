/**
 * The carriers a store can ship with, and how a shipment's tracking number becomes a link the shopper can open. The
 * fulfilment keeps the carrier's name as its `method` and the tracking number (or a tracking link the store pasted) as
 * its `trackingCode`; everything the shopper sees is worked out from those two, here, for the order page and the
 * shipped and delivered emails alike.
 */
export interface Carrier {
    code: string;
    name: string;
    /** Whether shoppers see the carrier's name (not for "Other carrier"). */
    shown: boolean;
    trackingUrl: ((trackingNumber: string) => string) | null;
}

const q = encodeURIComponent;

export const CARRIERS: Carrier[] = [
    { code: 'canada-post', name: 'Canada Post', shown: true, trackingUrl: n => `https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor=${q(n)}` },
    { code: 'purolator', name: 'Purolator', shown: true, trackingUrl: n => `https://www.purolator.com/en/shipping/tracker?pin=${q(n)}` },
    { code: 'usps', name: 'USPS', shown: true, trackingUrl: n => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${q(n)}` },
    { code: 'ups', name: 'UPS', shown: true, trackingUrl: n => `https://www.ups.com/track?tracknum=${q(n)}` },
    { code: 'fedex', name: 'FedEx', shown: true, trackingUrl: n => `https://www.fedex.com/fedextrack/?trknbr=${q(n)}` },
    { code: 'dhl', name: 'DHL', shown: true, trackingUrl: n => `https://www.dhl.com/global-en/home/tracking/tracking-express.html?submit=1&tracking-id=${q(n)}` },
    { code: 'royal-mail', name: 'Royal Mail', shown: true, trackingUrl: n => `https://www.royalmail.com/track-your-item#/tracking-results/${q(n)}` },
    { code: 'own-delivery', name: 'Delivered by the store', shown: true, trackingUrl: null },
    { code: 'other', name: 'Other carrier', shown: false, trackingUrl: null },
];

/**
 * A tracking link the store pasted in place of a number. Only http(s) ever becomes a link; anything else (even
 * `javascript:…`) stays text, shown escaped like any tracking number.
 */
export function trackingLink(value: string): string | null {
    if (!/^https?:\/\//i.test(value.trim())) return null;
    try {
        return new URL(value.trim()).toString();
    } catch {
        return null;
    }
}

/** The carrier a fulfilment's method names, if it's one of ours. */
export function carrierByName(method: string | null | undefined): Carrier | undefined {
    return CARRIERS.find(carrier => carrier.name === method);
}

/** The carrier's name for shoppers, or null when there's nothing useful to show. */
export function carrierShown(method: string | null | undefined): string | null {
    const carrier = carrierByName(method);
    if (carrier) return carrier.shown ? carrier.name : null;
    return method?.trim() || null;
}

/** The tracking number for shoppers: null when the store pasted a tracking link instead, or left it empty. */
export function trackingNumberShown(trackingCode: string | null | undefined): string | null {
    const value = trackingCode?.trim();
    return value && !trackingLink(value) ? value : null;
}

/** The link that tracks a shipment: the one the store pasted, or the carrier's page for the number. */
export function trackingUrlOf(method: string | null | undefined, trackingCode: string | null | undefined): string | null {
    const value = trackingCode?.trim();
    if (!value) return null;
    return trackingLink(value) ?? carrierByName(method)?.trackingUrl?.(value) ?? null;
}
