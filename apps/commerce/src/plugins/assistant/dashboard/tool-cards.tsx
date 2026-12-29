import { useRenderTool } from '@copilotkit/react-core/v2';
import { type StreamGroup, type ToolCall, type ToolRendererProps, type ToolRenderers, ToolRow, useActivity, useToolOutcome } from '@pgege/kaboo-react';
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
                    toolResult: fromActivity?.toolResult ?? resultText(result),
                    status: fromActivity?.status ?? (done ? 'success' : 'running'),
                }}
            />
        </div>
    );
}

/**
 * A tool result as text. The agent's stream JSON-encodes a plain-text result (`"line one\nline two"`), so it's decoded
 * once; anything else is shown as it came.
 */
function resultText(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    if (!value.startsWith('"')) return value;
    try {
        const decoded: unknown = JSON.parse(value);
        return typeof decoded === 'string' ? decoded : value;
    } catch {
        return value;
    }
}

/**
 * The agent's computer: one quiet line per command, saying what it did in the person's words (the label the workspace
 * service sends with the result). The command and its output are there for the curious, under Details.
 */
const COMPUTER_TOOL = 'workspace___sandbox_run';

function ComputerStep({ toolCallId, input, result, done }: { toolCallId?: string; input: unknown; result: unknown; done: boolean }) {
    const { groups } = useActivity();
    const fromActivity = findTool(groups, toolCallId);
    const outcome = useToolOutcome(toolCallId);
    const command = typeof (input as { command?: unknown } | null)?.command === 'string' ? (input as { command: string }).command : '';
    const output = resultText(fromActivity?.toolResult ?? result);
    const failed = outcome?.status === 'error' || fromActivity?.status === 'error' || /\(exit [1-9]\d*\)|\(stopped: ran out of time/.test(output ?? '');
    const approval = !!output && output.includes('"kaboo_approval"');
    const label = outcome?.label || (fromActivity?.toolLabel && fromActivity.toolLabel !== COMPUTER_TOOL ? fromActivity.toolLabel : undefined);
    return (
        <div className="kaboo-inline-tool">
            <ToolRow
                tool={{
                    toolUseId: toolCallId ?? COMPUTER_TOOL,
                    toolName: COMPUTER_TOOL,
                    toolLabel: label ?? (done ? 'Done' : 'Working on it'),
                    status: !done ? 'running' : failed ? 'error' : 'success',
                }}
            />
            {done && !approval && (command || output) && (
                <details className="my-1 text-xs">
                    <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">Details</summary>
                    <div className="mt-1 rounded-md border">
                        {command && <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words border-b px-2 py-1 font-mono text-muted-foreground">{command}</pre>}
                        {output && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words px-2 py-1 font-mono">{output}</pre>}
                    </div>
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
