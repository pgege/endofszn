import { Injectable } from '@nestjs/common';
import { Logger } from '@vendure/core';
import { AgentCoreSandboxProvider } from './agentcore';
import { LocalSandboxProvider } from './local';
import { SandboxProvider } from './sandbox-provider';

export const SANDBOX_PROVIDERS: Record<string, () => SandboxProvider> = {
    agentcore: () => new AgentCoreSandboxProvider(),
    local: () => new LocalSandboxProvider(),
};

/** Chooses the files sandbox by env: FILES_SANDBOX_PROVIDER (default local; agentcore on AWS), `none` turns it off. */
@Injectable()
export class SandboxRouter {
    private provider?: SandboxProvider | null;

    sandbox(): SandboxProvider | undefined {
        if (this.provider === undefined) {
            const name = (process.env.FILES_SANDBOX_PROVIDER || 'local').trim();
            const make = name === 'none' ? undefined : SANDBOX_PROVIDERS[name];
            if (name !== 'none' && !make) Logger.warn(`Unknown FILES_SANDBOX_PROVIDER "${name}"; known: ${Object.keys(SANDBOX_PROVIDERS).join(', ')}`, 'SandboxRouter');
            this.provider = make ? make() : null;
        }
        return this.provider ?? undefined;
    }
}
