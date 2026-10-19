import { Injectable } from '@nestjs/common';
import { Logger } from '@vendure/core';
import { BedrockStabilityProvider } from './bedrock-stability';
import { LocalProvider } from './local';
import { PICTURE_JOBS, PictureJob, PictureProvider } from './picture-provider';

export const PICTURE_PROVIDERS: Record<string, () => PictureProvider> = {
    'bedrock-stability': () => new BedrockStabilityProvider(),
    local: () => new LocalProvider(),
};

const DEFAULT_PROVIDER = 'bedrock-stability';

export const jobVariable = (job: PictureJob) => `PICTURES_PROVIDER_${job.toUpperCase().replace(/-/g, '_')}`;

@Injectable()
export class PictureRouter {
    private readonly made = new Map<string, PictureProvider>();
    private readonly unknown = new Set<string>();

    providerFor(job: PictureJob): PictureProvider | undefined {
        const name = (process.env[jobVariable(job)] || process.env.PICTURES_PROVIDER || DEFAULT_PROVIDER).trim();
        if (name === 'none') return undefined;
        const provider = this.provider(name);
        return provider?.jobs().includes(job) ? provider : undefined;
    }

    jobs(): PictureJob[] {
        return PICTURE_JOBS.filter(job => !!this.providerFor(job));
    }

    describe(): string {
        return PICTURE_JOBS.map(job => `${job}: ${this.providerFor(job)?.name ?? 'none'}`).join(', ');
    }

    private provider(name: string): PictureProvider | undefined {
        const known = this.made.get(name);
        if (known) return known;
        const make = PICTURE_PROVIDERS[name];
        if (!make) {
            if (!this.unknown.has(name)) {
                this.unknown.add(name);
                Logger.warn(`Unknown picture provider "${name}"; known: ${Object.keys(PICTURE_PROVIDERS).join(', ')}`, 'PictureRouter');
            }
            return undefined;
        }
        const provider = make();
        this.made.set(name, provider);
        return provider;
    }
}
