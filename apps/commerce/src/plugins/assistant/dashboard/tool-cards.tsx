import { useRenderTool } from '@copilotkit/react-core/v2';
import { type StreamGroup, type ToolCall, type ToolRendererProps, type ToolRenderers, ToolRow, useActivity } from '@pgege/kaboo-react';
import { createContext } from 'react';
import { z } from 'zod';
import { humanize } from './format';

export const NavigateContext = createContext<(path: string) => void>(() => undefined);

function findTool(groups: Record<string, StreamGroup>, toolCallId: string | undefined): ToolCall | undefined {
    if (!toolCallId) return undefined;
    for (const group of Object.values(groups)) {
        const match = group.tools.find(tool => tool.toolUseId === toolCallId);
        if (match) return match;
    }
    return undefined;
}

function AnyStep({ name, toolCallId, result, done }: { name: string; toolCallId?: string; result: unknown; done: boolean }) {
    const { groups } = useActivity();
    const fromActivity = findTool(groups, toolCallId);
    if (name === 'ask_user') return null;
    return (
        <div className="kaboo-inline-tool">
            <ToolRow
                tool={{
                    toolUseId: toolCallId ?? name,
                    toolName: name,
                    toolLabel: fromActivity?.toolLabel || humanize(name.split('___').pop() ?? name),
                    toolResult: fromActivity?.toolResult ?? (typeof result === 'string' ? result : undefined),
                    status: fromActivity?.status ?? (done ? 'success' : 'running'),
                }}
            />
        </div>
    );
}

/** The agent's computer: one card per command, labelled by what it did, with the command and its output to open. */
const COMPUTER_TOOL = 'workspace___sandbox_run';

function ComputerStep({ toolCallId, input, result, done }: { toolCallId?: string; input: unknown; result: unknown; done: boolean }) {
    const { groups } = useActivity();
    const fromActivity = findTool(groups, toolCallId);
    const command = typeof (input as { command?: unknown } | null)?.command === 'string' ? (input as { command: string }).command : '';
    const output = fromActivity?.toolResult ?? (typeof result === 'string' ? result : undefined);
    const failed = fromActivity?.status === 'error' || /\(exit [1-9]\d*\)|\(stopped: ran out of time/.test(output ?? '');
    const approval = !!output && output.includes('"kaboo_approval"');
    return (
        <div className="kaboo-inline-tool">
            <ToolRow
                tool={{
                    toolUseId: toolCallId ?? COMPUTER_TOOL,
                    toolName: COMPUTER_TOOL,
                    toolLabel: fromActivity?.toolLabel && fromActivity.toolLabel !== COMPUTER_TOOL ? fromActivity.toolLabel : done ? 'Worked in the computer' : 'Working in the computer',
                    toolInput: command.split('\n')[0].slice(0, 160),
                    status: !done ? 'running' : failed ? 'error' : 'success',
                }}
            />
            {done && !approval && (command.includes('\n') || output) && (
                <details className="my-1 rounded-md border text-xs">
                    <summary className="cursor-pointer px-2 py-1 text-muted-foreground">Command and output</summary>
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words border-b px-2 py-1 font-mono text-muted-foreground">{command}</pre>
                    {output && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words px-2 py-1 font-mono">{output}</pre>}
                </details>
            )}
        </div>
    );
}

const anyParameters = z.record(z.string(), z.unknown());

export function MerchantToolCards() {
    useRenderTool(
        {
            name: '*',
            render: ({ name, status, result, toolCallId }: { name: string; status: string; result?: unknown; toolCallId?: string }) => (
                <AnyStep name={name} toolCallId={toolCallId} result={result} done={status === 'complete'} />
            ),
        },
        [],
    );
    useRenderTool(
        {
            name: COMPUTER_TOOL,
            parameters: anyParameters,
            render: ({ status, parameters, result, toolCallId }) => <ComputerStep toolCallId={toolCallId} input={parameters} result={result} done={status === 'complete'} />,
        },
        [],
    );
    return null;
}

function TimelineCard({ tool }: ToolRendererProps) {
    return <ComputerStep toolCallId={tool.toolUseId} input={tool.toolInput} result={tool.toolResult} done={tool.status !== 'running'} />;
}

export const merchantToolRenderers: ToolRenderers = { [COMPUTER_TOOL]: TimelineCard };
