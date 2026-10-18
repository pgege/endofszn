import { brandSchema, type ChangeResult, type Design, type Version } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import { EventBus, RequestContext, UserInputError } from '@vendure/core';
import { StoreBrandService } from '../../brand/services/store-brand.service';
import { StudioDesignAction, StudioDesignEvent } from '../studio.events';
import { StudioAccessService } from './studio-access.service';
import { StudioClient } from './studio-client';

export interface StoreDesignFileInput {
    path: string;
    contents?: string | null;
    baseHash?: string | null;
}

const toDesign = (design: Design) => ({ ...design, createdAt: new Date(design.createdAt), updatedAt: new Date(design.updatedAt), flags: design.flags.map(flag => ({ ...flag, at: new Date(flag.at) })) });
const toVersion = (version: Version) => ({ ...version, createdAt: new Date(version.createdAt) });

function diagnostics(result: ChangeResult) {
    return [
        ...result.compileErrors.map(item => ({ kind: 'compile', ...item })),
        ...result.types.map(item => ({ kind: 'types', ...item })),
        ...result.lint.map(item => ({ kind: 'lint', ...item })),
    ];
}

@Injectable()
export class StudioDesignService {
    constructor(
        private client: StudioClient,
        private access: StudioAccessService,
        private eventBus: EventBus,
        private brands: StoreBrandService,
    ) {}

    async list(ctx: RequestContext, archived: boolean) {
        const store = this.access.assertView(ctx);
        return (await this.client.designs(store.code, archived)).map(toDesign);
    }

    async get(ctx: RequestContext, id: string) {
        this.access.assertView(ctx);
        try {
            return toDesign(await this.access.design(ctx, id));
        } catch (error) {
            if (error instanceof UserInputError) return null;
            throw error;
        }
    }

    async create(ctx: RequestContext, name: string, brand: unknown) {
        const store = this.access.assertEdit(ctx);
        const parsed = brandSchema.safeParse(brand ?? (await this.brands.forStudio(ctx)));
        if (!parsed.success) throw new UserInputError(`The brand isn't valid: ${parsed.error.issues.map(issue => `${issue.path.join('.')} ${issue.message}`).join('; ')}`);
        const design = await this.client.createDesign(store.code, { name: this.name(name), actor: await this.access.actor(ctx), from: { kind: 'template', brand: parsed.data } });
        await this.announce(ctx, 'created', design);
        return toDesign(design);
    }

    async duplicate(ctx: RequestContext, id: string, name?: string | null) {
        const store = this.access.assertEdit(ctx);
        const source = await this.access.design(ctx, id);
        const design = await this.client.createDesign(store.code, { name: this.name(name ?? `${source.name} copy`), actor: await this.access.actor(ctx), from: { kind: 'copy', designId: source.id } });
        await this.announce(ctx, 'duplicated', design, { message: `From ${source.name}` });
        return toDesign(design);
    }

    async rename(ctx: RequestContext, id: string, name: string) {
        const store = this.access.assertEdit(ctx);
        const before = await this.access.design(ctx, id);
        const design = await this.client.updateDesign(store.code, id, { name: this.name(name) });
        await this.announce(ctx, 'renamed', design, { previousName: before.name });
        return toDesign(design);
    }

    async setArchived(ctx: RequestContext, id: string, archived: boolean) {
        const store = this.access.assertEdit(ctx);
        await this.access.design(ctx, id);
        const design = await this.client.updateDesign(store.code, id, { status: archived ? 'archived' : 'active' });
        await this.announce(ctx, archived ? 'archived' : 'unarchived', design);
        return toDesign(design);
    }

    async versions(ctx: RequestContext, id: string, before?: number | null, take?: number | null) {
        const store = this.access.assertView(ctx);
        await this.access.design(ctx, id);
        return (await this.client.versions(store.code, id, { before, take: Math.min(Math.max(take ?? 20, 1), 50) })).map(toVersion);
    }

    async preview(ctx: RequestContext, id: string, version?: number | null, path?: string | null) {
        const store = this.access.assertView(ctx);
        await this.access.design(ctx, id);
        if (path && !path.startsWith('/')) throw new UserInputError('A preview path starts with /');
        const link = await this.client.previewLink(store.code, id, { version, ttlSeconds: 4 * 3600, ...(path ? { path } : {}) });
        return { url: link.url, expiresAt: new Date(link.expiresAt), tree: link.tree };
    }

    async restore(ctx: RequestContext, id: string, version: number) {
        const store = this.access.assertEdit(ctx);
        const design = await this.access.design(ctx, id);
        const restored = await this.client.restore(store.code, id, { actor: await this.access.actor(ctx), version });
        await this.announce(ctx, 'restored', design, { version: restored.number, message: `Restored version ${version}` });
        return toVersion(restored);
    }

    async files(ctx: RequestContext, id: string, version?: number | null) {
        const store = this.access.assertEdit(ctx);
        await this.access.design(ctx, id);
        const tree = await this.client.tree(store.code, id, version);
        const manifest = tree.files.find(file => file.path === '.studio/manifest.json');
        let protectedFiles: string[] = [];
        if (manifest) {
            const blob = (await this.client.blobs(store.code, id, [manifest.hash])).blobs[manifest.hash];
            try {
                protectedFiles = (JSON.parse(blob?.text ?? '{}') as { protected?: string[] }).protected ?? [];
            } catch {
                protectedFiles = [];
            }
        }
        return { tree: tree.tree, files: tree.files, protected: protectedFiles };
    }

    async file(ctx: RequestContext, id: string, path: string, version?: number | null) {
        const store = this.access.assertEdit(ctx);
        await this.access.design(ctx, id);
        const entry = (await this.client.tree(store.code, id, version)).files.find(file => file.path === path);
        if (!entry) return null;
        const blob = (await this.client.blobs(store.code, id, [entry.hash])).blobs[entry.hash];
        return { path, hash: entry.hash, text: blob?.text ?? null, base64: blob?.base64 ?? null };
    }

    async save(ctx: RequestContext, id: string, files: StoreDesignFileInput[], message?: string | null) {
        const store = this.access.assertEdit(ctx);
        const design = await this.access.design(ctx, id);
        if (!files.length) throw new UserInputError('Choose at least one file to save');
        const saved = await this.client.saveFiles(store.code, id, {
            actor: await this.access.actor(ctx),
            message: message?.trim() || null,
            files: files.map(file => ({ path: file.path, contents: file.contents ?? null, baseHash: file.baseHash ?? null })),
        });
        const touched = [...saved.result.changed, ...saved.result.deleted];
        if (touched.length) await this.announce(ctx, 'saved', design, { files: touched, version: saved.version?.number ?? null, message: message ?? null });
        return {
            version: saved.version ? toVersion(saved.version) : null,
            conflicts: saved.conflicts,
            changed: saved.result.changed,
            deleted: saved.result.deleted,
            refused: saved.result.refused,
            diagnostics: diagnostics(saved.result),
            preview: saved.result.preview,
            draftTree: saved.result.draft,
        };
    }

    async format(ctx: RequestContext, id: string, path: string, text: string) {
        const store = this.access.assertEdit(ctx);
        await this.access.design(ctx, id);
        return this.client.format(store.code, id, path, text);
    }

    async codeArchive(ctx: RequestContext, id: string) {
        const store = this.access.assertEdit(ctx);
        const design = await this.access.design(ctx, id);
        const bytes = await this.client.archive(store.code, id);
        return { filename: `${design.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'design'}.zip`, base64: bytes.toString('base64') };
    }

    async warm(ctx: RequestContext, id: string, purpose: 'chat' | 'code') {
        const store = this.access.assertEdit(ctx);
        await this.access.design(ctx, id);
        await this.client.warm(store.code, id, purpose);
        return true;
    }

    async runCheck(ctx: RequestContext, id: string, version?: number | null) {
        const store = this.access.assertEdit(ctx);
        await this.access.design(ctx, id);
        return this.client.check(store.code, id, version);
    }

    async checkResult(ctx: RequestContext, id: string, version?: number | null) {
        const store = this.access.assertView(ctx);
        await this.access.design(ctx, id);
        const { result } = await this.client.request<{ result: unknown }>(store.code, 'GET', `/designs/${encodeURIComponent(id)}/check-result${version ? `?version=${version}` : ''}`, null);
        return result;
    }

    private name(name: string): string {
        const trimmed = name.trim();
        if (!trimmed || trimmed.length > 80) throw new UserInputError('A design name has 1 to 80 characters');
        return trimmed;
    }

    private announce(ctx: RequestContext, action: StudioDesignAction, design: Design, details: StudioDesignEvent['details'] = {}) {
        return this.eventBus.publish(new StudioDesignEvent(ctx, ctx.channel, action, { id: design.id, name: design.name }, details));
    }
}
