export interface RunInput {
    document?: string;
    variables?: Record<string, unknown>;
    store?: string;
    description?: string;
}

export function runInputOf(input: unknown): RunInput {
    if (typeof input === 'string') {
        try {
            return runInputOf(JSON.parse(input));
        } catch {
            return {};
        }
    }
    return input && typeof input === 'object' ? (input as RunInput) : {};
}

export function rootFields(document: string | undefined): string[] {
    if (!document) return [];
    const body = document.replace(/#[^\n]*/g, '');
    const fields: string[] = [];
    let depth = 0;
    let parens = 0;
    for (let i = 0; i < body.length; i++) {
        const char = body[i];
        if (char === '"') {
            const end = body.indexOf('"', i + 1);
            i = end === -1 ? body.length : end;
        } else if (char === '(') parens++;
        else if (char === ')') parens--;
        else if (parens > 0) continue;
        else if (char === '{') depth++;
        else if (char === '}') depth--;
        else if (depth === 1) {
            const rest = body.slice(i);
            const skip = /^(@\w+|\.\.\.\s*(on\s+)?\w+)/.exec(rest);
            if (skip) {
                i += skip[0].length - 1;
                continue;
            }
            const match = /^([A-Za-z_]\w*)(\s*:\s*([A-Za-z_]\w*))?/.exec(rest);
            if (match) {
                fields.push(match[3] ?? match[1]);
                i += match[0].length - 1;
            }
        }
    }
    return fields;
}

export function humanize(name: string): string {
    const words = name
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/_/g, ' ')
        .toLowerCase()
        .trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

export function formatMoney(minor: number, currency: string | undefined): string {
    try {
        return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(minor / 100);
    } catch {
        return (minor / 100).toFixed(2);
    }
}

const MONEY_FIELD = /(price|amount|total|shipping|subTotal)/i;

export function formatValue(field: string, value: unknown, currency?: string): string {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'number' && MONEY_FIELD.test(field)) return formatMoney(value, currency);
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (Array.isArray(value) && value.every(item => typeof item !== 'object')) return value.join(', ');
    if (typeof value === 'object') {
        const text = JSON.stringify(value);
        return text.length > 80 ? `${text.slice(0, 77)}…` : text;
    }
    return String(value);
}

export function resultData(result: unknown): Record<string, unknown> | undefined {
    try {
        const body = typeof result === 'string' ? JSON.parse(result) : result;
        return (body as { data?: Record<string, unknown> } | null)?.data ?? undefined;
    } catch {
        return undefined;
    }
}

export function resultError(result: unknown): string | undefined {
    try {
        const body = typeof result === 'string' ? JSON.parse(result) : result;
        return (body as { errors?: Array<{ message?: string }> } | null)?.errors?.[0]?.message;
    } catch {
        return undefined;
    }
}

export function waitsForApproval(result: unknown): boolean {
    try {
        const body = typeof result === 'string' ? JSON.parse(result) : result;
        return !!(body as { kaboo_approval?: unknown } | null)?.kaboo_approval;
    } catch {
        return false;
    }
}

/** The store's name as people know it (its storefront name), else its code. */
export function storeNameOf(channel: { code: string; customFields?: unknown } | undefined): string | undefined {
    const name = (channel?.customFields as { storefrontName?: string | null } | undefined)?.storefrontName;
    return name || channel?.code;
}
