import { Injectable } from '@nestjs/common';

export interface SkillView {
    name: string;
    description: string;
    title: string;
    audiences: string[];
    body: string;
    files: string[];
}

/** The skills service's internal API (`apps/skills`, behind the shared internal key). */
@Injectable()
export class SkillsClient {
    private readonly base = (process.env.SKILLS_URL ?? 'http://localhost:3103').replace(/\/$/, '');

    list(audience: string, search?: string | null): Promise<SkillView[]> {
        const query = new URLSearchParams({ audience, ...(search?.trim() ? { search } : {}) });
        return this.get<SkillView[]>(`/internal/skills?${query}`);
    }

    async one(audience: string, name: string): Promise<SkillView | null> {
        try {
            return await this.get<SkillView>(`/internal/skills/${encodeURIComponent(name)}?${new URLSearchParams({ audience })}`);
        } catch (error) {
            if ((error as { status?: number }).status === 404) return null;
            throw error;
        }
    }

    private async get<T>(path: string): Promise<T> {
        const response = await fetch(`${this.base}${path}`, {
            headers: { 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw Object.assign(new Error(`The skills service answered ${response.status}`), { status: response.status });
        return (await response.json()) as T;
    }
}
