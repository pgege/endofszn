import {
    type Actor,
    type Deployment,
    deploymentSchema,
    type Design,
    designSchema,
    type FileTree,
    fileTreeSchema,
    formatResponseSchema,
    type PreviewLink,
    previewLinkSchema,
    type Routing,
    routingSchema,
    type SaveFilesResponse,
    saveFilesResponseSchema,
    STUDIO_INTERNAL_HEADER,
    type Version,
    versionSchema,
} from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import { ForbiddenError, UserInputError } from '@vendure/core';
import { z } from 'zod';

export function studioUrl(): string {
    return (process.env.STUDIO_INTERNAL_URL ?? 'http://localhost:3105').replace(/\/+$/, '');
}

export class StudioUnavailableError extends Error {}

const blobsSchema = z.object({ blobs: z.record(z.string(), z.object({ text: z.string().nullable(), base64: z.string().nullable() })) });

@Injectable()
export class StudioClient {
    async request<T>(store: string, method: string, route: string, schema: z.ZodType<T> | null, body?: unknown, timeoutMs = 60_000): Promise<T> {
        let response: Response;
        try {
            response = await fetch(`${studioUrl()}/internal/studio${route}`, {
                method,
                headers: { 'content-type': 'application/json', [STUDIO_INTERNAL_HEADER]: process.env.COMMERCE_INTERNAL_KEY ?? '', 'x-studio-store': store },
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch {
            throw new StudioUnavailableError('The storefront studio could not be reached. Try again in a moment.');
        }
        const data = (await response.json().catch(() => null)) as { message?: string | string[] } | null;
        if (!response.ok) {
            const message = Array.isArray(data?.message) ? data.message.join('; ') : (data?.message ?? `The studio answered ${response.status}`);
            if (response.status === 404) throw new UserInputError(message);
            if (response.status === 403) throw new ForbiddenError();
            if (response.status === 400 || response.status === 409) throw new UserInputError(message);
            throw new StudioUnavailableError(message);
        }
        return schema ? schema.parse(data) : (data as T);
    }

    designs(store: string, archived: boolean): Promise<Design[]> {
        return this.request(store, 'GET', `/designs${archived ? '?archived=true' : ''}`, z.array(designSchema));
    }

    design(store: string, id: string): Promise<Design> {
        return this.request(store, 'GET', `/designs/${encodeURIComponent(id)}`, designSchema);
    }

    async designInStore(store: string, id: string): Promise<boolean> {
        if (!/^[0-9a-f-]{36}$/.test(id)) return false;
        try {
            await this.design(store, id);
            return true;
        } catch (error) {
            if (error instanceof UserInputError) return false;
            throw error;
        }
    }

    createDesign(store: string, body: { name: string; actor: Actor; from: { kind: 'template'; brand?: unknown } | { kind: 'copy'; designId: string } }): Promise<Design> {
        return this.request(store, 'POST', '/designs', designSchema, { store, ...body }, 180_000);
    }

    updateDesign(store: string, id: string, changes: { name?: string; status?: 'active' | 'archived' }): Promise<Design> {
        return this.request(store, 'PATCH', `/designs/${encodeURIComponent(id)}`, designSchema, changes);
    }

    tree(store: string, id: string, version?: number | null): Promise<FileTree> {
        return this.request(store, 'GET', `/designs/${encodeURIComponent(id)}/tree${version ? `?version=${version}` : ''}`, fileTreeSchema);
    }

    blobs(store: string, id: string, hashes: string[]) {
        return this.request(store, 'POST', `/designs/${encodeURIComponent(id)}/blobs`, blobsSchema, { hashes });
    }

    saveFiles(store: string, id: string, body: { actor: Actor; message?: string | null; files: Array<{ path: string; contents: string | null; baseHash: string | null }> }): Promise<SaveFilesResponse> {
        return this.request(store, 'POST', `/designs/${encodeURIComponent(id)}/files`, saveFilesResponseSchema, body, 15 * 60_000);
    }

    versions(store: string, id: string, options: { before?: number | null; take?: number | null }): Promise<Version[]> {
        const query = new URLSearchParams();
        if (options.before) query.set('before', String(options.before));
        if (options.take) query.set('take', String(options.take));
        return this.request(store, 'GET', `/designs/${encodeURIComponent(id)}/versions${query.size ? `?${query}` : ''}`, z.array(versionSchema));
    }

    async restore(store: string, id: string, body: { actor: Actor; version: number }): Promise<Version> {
        const { version } = await this.request(store, 'POST', `/designs/${encodeURIComponent(id)}/restore`, z.object({ version: versionSchema.nullable() }), body, 15 * 60_000);
        if (!version) throw new UserInputError(`The draft already matches version ${body.version}`);
        return version;
    }

    previewLink(store: string, id: string, body: { version?: number | null; ttlSeconds?: number; path?: string }): Promise<PreviewLink> {
        return this.request(store, 'POST', `/designs/${encodeURIComponent(id)}/preview-link`, previewLinkSchema, body);
    }

    previewContent(store: string, id: string, values: unknown): Promise<unknown> {
        return this.request(store, 'POST', `/designs/${encodeURIComponent(id)}/preview-content`, null, { values });
    }

    async format(store: string, id: string, path: string, text: string): Promise<string> {
        return (await this.request(store, 'POST', `/designs/${encodeURIComponent(id)}/format`, formatResponseSchema, { path, text }, 120_000)).text;
    }

    warm(store: string, id: string, purpose: 'chat' | 'code'): Promise<unknown> {
        return this.request(store, 'POST', `/designs/${encodeURIComponent(id)}/warm`, null, { for: purpose });
    }

    check(store: string, id: string, version?: number | null): Promise<unknown> {
        return this.request(store, 'POST', `/designs/${encodeURIComponent(id)}/check`, null, version ? { version } : {}, 15 * 60_000);
    }

    deploy(store: string, id: string, body: { actor: Actor; version?: number | null }): Promise<Deployment> {
        return this.request(store, 'POST', `/designs/${encodeURIComponent(id)}/deployments`, deploymentSchema, body);
    }

    deployments(store: string, design?: string | null, take?: number | null): Promise<Deployment[]> {
        const query = new URLSearchParams();
        if (design) query.set('design', design);
        if (take) query.set('take', String(take));
        return this.request(store, 'GET', `/deployments${query.size ? `?${query}` : ''}`, z.array(deploymentSchema));
    }

    routing(store: string): Promise<Routing> {
        return this.request(store, 'GET', '/routing', routingSchema);
    }

    setLive(store: string, body: { actor: Actor; deployment: string }): Promise<Routing> {
        return this.request(store, 'POST', '/routing/live', routingSchema, body);
    }

    rollBack(store: string, body: { actor: Actor }): Promise<Routing> {
        return this.request(store, 'POST', '/routing/roll-back', routingSchema, body);
    }

    syncRouting(store: string): Promise<unknown> {
        return this.request(store, 'POST', '/routing/sync', null, {});
    }

    rerender(store: string, body: { paths?: string[]; removed?: string[]; all?: boolean; design?: string | null; urgency: 'soon' | 'hourly' }): Promise<unknown> {
        return this.request(store, 'POST', '/rerender', null, body, 15_000);
    }

    async archive(store: string, id: string): Promise<Buffer> {
        let response: Response;
        try {
            response = await fetch(`${studioUrl()}/internal/studio/designs/${encodeURIComponent(id)}/archive`, {
                headers: { [STUDIO_INTERNAL_HEADER]: process.env.COMMERCE_INTERNAL_KEY ?? '', 'x-studio-store': store },
                signal: AbortSignal.timeout(120_000),
            });
        } catch {
            throw new StudioUnavailableError('The storefront studio could not be reached. Try again in a moment.');
        }
        if (response.status === 404) throw new UserInputError('There is no such design in this store');
        if (!response.ok) throw new StudioUnavailableError(`The studio answered ${response.status}`);
        return Buffer.from(await response.arrayBuffer());
    }
}
