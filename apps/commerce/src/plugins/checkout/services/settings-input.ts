import { UserInputError } from '@vendure/core';

const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function optionalText(value: string | null | undefined, label: string, max: number): string | null | undefined {
    if (value === undefined) return undefined;
    const text = value?.trim() ?? '';
    if (text.length > max) throw new UserInputError(`${label} can be up to ${max} characters`);
    return text || null;
}

export function requiredText(value: string | null | undefined, label: string, max: number): string | undefined {
    if (value === undefined) return undefined;
    const text = value?.trim() ?? '';
    if (!text || text.length > max) throw new UserInputError(`${label} needs 1 to ${max} characters`);
    return text;
}

export function optionalUrl(value: string | null | undefined, label: string): string | null | undefined {
    const text = optionalText(value, label, 500);
    if (!text) return text;
    let url: URL;
    try {
        url = new URL(text);
    } catch {
        throw new UserInputError(`${label} must be a full web address starting with https://`);
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new UserInputError(`${label} must be a full web address starting with https://`);
    }
    return url.toString();
}

export function optionalEmail(value: string | null | undefined, label: string): string | null | undefined {
    const text = optionalText(value, label, 200);
    if (text && !EMAIL_ADDRESS.test(text)) throw new UserInputError(`${label} must be an email address`);
    return text?.toLowerCase() ?? text;
}

export function optionalPhone(value: string | null | undefined, label: string): string | null | undefined {
    const text = optionalText(value, label, 40);
    if (text && !/^[0-9+()\-.\s]{5,40}$/.test(text)) throw new UserInputError(`${label} can only use digits, spaces and + ( ) - .`);
    return text;
}

export function oneOf<T extends string>(value: T | null | undefined, allowed: readonly T[], label: string): T | undefined {
    if (value == null) return undefined;
    if (!allowed.includes(value)) throw new UserInputError(`${label} must be one of ${allowed.join(', ')}`);
    return value;
}

export function changesBetween<T extends object>(before: T, after: T, fields: Array<keyof T>): Record<string, { before: unknown; after: unknown }> {
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    for (const field of fields) {
        if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
            changes[String(field)] = { before: before[field], after: after[field] };
        }
    }
    return changes;
}
