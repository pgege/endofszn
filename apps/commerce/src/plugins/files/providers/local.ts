import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { CommandResult, SandboxProvider } from './sandbox-provider';

const run = promisify(execFile);
const IMAGE = () => process.env.FILES_SANDBOX_IMAGE || 'endofszn/files-sandbox:local';

/**
 * A Docker container from tools/files-sandbox (Python and the same libraries as AgentCore's), for local work and the
 * checks. Unlike AgentCore's it can reach the network, which local development needs to fetch files from commerce.
 * Build it with `docker build -t endofszn/files-sandbox:local tools/files-sandbox`.
 */
export class LocalSandboxProvider implements SandboxProvider {
    readonly name = 'local';

    async start(_label: string, seconds: number): Promise<string> {
        const id = `endofszn-files-${randomUUID().slice(0, 12)}`;
        await run('docker', ['run', '-d', '--rm', '--name', id, '--add-host=host.docker.internal:host-gateway', '--memory=2g', '--cpus=2', IMAGE(), 'sleep', String(seconds)]);
        return id;
    }

    async exec(id: string, command: string): Promise<CommandResult> {
        try {
            const { stdout, stderr } = await run('docker', ['exec', id, 'bash', '-c', command], { maxBuffer: 64 * 1024 * 1024 });
            return { stdout, stderr, exitCode: 0 };
        } catch (error) {
            const failure = error as { stdout?: string; stderr?: string; code?: number | string };
            return { stdout: failure.stdout ?? '', stderr: failure.stderr ?? String(error), exitCode: typeof failure.code === 'number' ? failure.code : 1 };
        }
    }

    async alive(id: string): Promise<boolean> {
        try {
            const { stdout } = await run('docker', ['inspect', '-f', '{{.State.Running}}', id]);
            return stdout.trim() === 'true';
        } catch {
            return false;
        }
    }

    async stop(id: string): Promise<void> {
        await run('docker', ['rm', '-f', id]).catch(() => undefined);
    }
}
