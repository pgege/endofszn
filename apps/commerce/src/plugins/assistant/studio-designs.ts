export function studioUrl(): string {
    return (process.env.STUDIO_INTERNAL_URL ?? 'http://localhost:3105').replace(/\/+$/, '');
}

export async function designInStore(store: string, design: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/.test(design)) return false;
    const response = await fetch(`${studioUrl()}/internal/studio/designs/${design}`, {
        headers: { 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '', 'x-studio-store': store },
        signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`The studio could not check the design (${response.status})`);
    return true;
}
