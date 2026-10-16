export interface FeeTerms {
    enabled: boolean;
    percentBps: number;
    fixedMinor: number;
}

export function feeText(fee: FeeTerms, currencyCode?: string): string {
    if (!fee.enabled) return 'No fee';
    const percent = `${fee.percentBps / 100}%`;
    if (!fee.fixedMinor) return percent;
    const fixed = currencyCode
        ? new Intl.NumberFormat(undefined, { style: 'currency', currency: currencyCode }).format(fee.fixedMinor / 100)
        : `${fee.fixedMinor} (smallest unit)`;
    return `${percent} + ${fixed}`;
}
