import { type Actor, STUDIO_INTERNAL_HEADER } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import { ForbiddenError, UserInputError } from '@vendure/core';

export function studioUrl(): string {
    return (process.env.STUDIO_INTERNAL_URL ?? 'http://localhost:3105').replace(/\/+$/, '');
}

export class StudioUnavailableError extends Error {}

export interface StudioActivity {
    action: string;
    design: { id: string; name: string };
    version?: number | null;
    files?: string[];
    message?: string | null;
    previousName?: string;
    deployment?: string | null;
}

interface StudioResponse {
    data: Record<string, unknown> | null;
    errors?: Array<{ message: string; extensions?: { code?: string } }>;
    extensions?: { activity?: StudioActivity[] };
}

const USER_ERRORS = new Set(['BAD_USER_INPUT', 'NOT_FOUND', 'CONFLICT', 'BUSY', 'STALE']);

@Injectable()
export class StudioClient {
    async execute(store: string | null, actor: Actor | null, query: string, variables: Record<string, unknown> = {}, timeoutMs = 15 * 60_000): Promise<StudioResponse> {
        let response: Response;
        try {
            response = await fetch(`${studioUrl()}/internal/studio/graphql`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    [STUDIO_INTERNAL_HEADER]: process.env.COMMERCE_INTERNAL_KEY ?? '',
                    ...(store ? { 'x-studio-store': store } : {}),
                    ...(actor ? { 'x-studio-principal': Buffer.from(JSON.stringify(actor)).toString('base64url') } : {}),
                },
                body: JSON.stringify({ query, variables }),
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch {
            throw new StudioUnavailableError('The storefront studio could not be reached. Try again in a moment.');
        }
        const body = (await response.json().catch(() => null)) as (StudioResponse & { message?: string }) | null;
        if (!response.ok || !body) throw new StudioUnavailableError(body?.message ?? `The studio answered ${response.status}`);
        return body;
    }

    async call<T>(store: string | null, query: string, variables: Record<string, unknown> = {}): Promise<T> {
        const result = await this.execute(store, null, query, variables);
        const error = result.errors?.[0];
        if (error) throw errorOf(error);
        return result.data as T;
    }

    async designInStore(store: string, id: string): Promise<boolean> {
        if (!/^[0-9a-f-]{36}$/.test(id)) return false;
        return !!(await this.call<{ studioDesign: { id: string } | null }>(store, 'query($id: String!) { studioDesign(id: $id) { id } }', { id })).studioDesign;
    }

    async rootDesign(store: string, id: string): Promise<string> {
        if (!/^[0-9a-f-]{36}$/.test(id)) return id;
        const found = await this.call<{ studioDesign: { parentId: string | null } | null }>(store, 'query($id: String!) { studioDesign(id: $id) { parentId } }', { id }).catch(() => null);
        return found?.studioDesign?.parentId ?? id;
    }

    rerender(store: string, input: { paths?: string[]; removed?: string[]; all?: boolean; design?: string | null; urgency: 'soon' | 'hourly' }): Promise<unknown> {
        return this.call(store, 'mutation($input: StudioRerenderInput!) { requestStudioRerender(input: $input) }', { input });
    }

    syncRouting(store: string): Promise<unknown> {
        return this.call(store, 'mutation { syncStudioRouting }');
    }
}

export function errorOf(error: { message: string; extensions?: { code?: string } }): Error {
    const code = error.extensions?.code ?? '';
    if (code === 'FORBIDDEN') return new ForbiddenError();
    if (USER_ERRORS.has(code)) return new UserInputError(error.message);
    return new StudioUnavailableError(error.message);
}
