import {
    BedrockAgentCoreClient,
    GetCodeInterpreterSessionCommand,
    InvokeCodeInterpreterCommand,
    StartCodeInterpreterSessionCommand,
    StopCodeInterpreterSessionCommand,
} from '@aws-sdk/client-bedrock-agentcore';
import { CommandResult, SandboxProvider } from './sandbox-provider';

const ERRORS = ['accessDeniedException', 'conflictException', 'internalServerException', 'resourceNotFoundException', 'serviceQuotaExceededException', 'throttlingException', 'validationException'] as const;
const clean = (text?: string) => (text ?? '').replace(/\r/g, '');

/**
 * AgentCore Code Interpreter (FILES_SANDBOX_ID): AWS's sandbox in our VPC without internet, whose only way out is S3
 * through the gateway endpoint. Commands run as an unprivileged user in its home folder.
 */
export class AgentCoreSandboxProvider implements SandboxProvider {
    readonly name = 'agentcore';
    private client?: BedrockAgentCoreClient;

    private agentcore(): BedrockAgentCoreClient {
        this.client ??= new BedrockAgentCoreClient({ region: process.env.FILES_SANDBOX_REGION || process.env.AWS_REGION || 'us-east-1' });
        return this.client;
    }

    private interpreter(): string {
        const id = process.env.FILES_SANDBOX_ID;
        if (!id) throw new Error('FILES_SANDBOX_ID is not set');
        return id;
    }

    async start(label: string, seconds: number): Promise<string> {
        const started = await this.agentcore().send(
            new StartCodeInterpreterSessionCommand({ codeInterpreterIdentifier: this.interpreter(), name: label.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 48), sessionTimeoutSeconds: seconds }),
        );
        if (!started.sessionId) throw new Error('AgentCore started no sandbox session');
        return started.sessionId;
    }

    async exec(id: string, command: string): Promise<CommandResult> {
        const response = await this.agentcore().send(
            new InvokeCodeInterpreterCommand({ codeInterpreterIdentifier: this.interpreter(), sessionId: id, name: 'executeCommand', arguments: { command } }),
        );
        let result: CommandResult = { stdout: '', stderr: '', exitCode: 0 };
        for await (const event of response.stream ?? []) {
            if (event.result) {
                const structured = (event.result.structuredContent ?? {}) as { stdout?: string; stderr?: string; exitCode?: number };
                const text = (event.result.content ?? []).map(item => item.text ?? '').join('\n');
                result = { stdout: clean(structured.stdout ?? text), stderr: clean(structured.stderr), exitCode: structured.exitCode ?? (event.result.isError ? 1 : 0) };
            }
            for (const key of ERRORS) {
                const failure = (event as unknown as Record<string, { message?: string } | undefined>)[key];
                if (failure) result = { stdout: '', stderr: `${key}: ${failure.message ?? ''}`, exitCode: 1 };
            }
        }
        return result;
    }

    async alive(id: string): Promise<boolean> {
        try {
            const session = await this.agentcore().send(new GetCodeInterpreterSessionCommand({ codeInterpreterIdentifier: this.interpreter(), sessionId: id }));
            return session.status === 'READY';
        } catch {
            return false;
        }
    }

    async stop(id: string): Promise<void> {
        await this.agentcore()
            .send(new StopCodeInterpreterSessionCommand({ codeInterpreterIdentifier: this.interpreter(), sessionId: id }))
            .catch(() => undefined);
    }
}
