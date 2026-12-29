import { useRenderTool } from '@copilotkit/react-core/v2';
import {
    type StreamGroup,
    type ToolCall,
    type ToolRendererProps,
    type ToolRenderers,
    ToolRow,
    useActivity,
} from '@pgege/kaboo-react';
import { useChannel } from '@vendure/dashboard';
import { CheckCircle2, CircleAlert } from 'lucide-react';
import { createContext, ReactNode, useContext } from 'react';
import { z } from 'zod';
import { formatMoney, humanize, resultData, resultError, rootFields, runInputOf, waitsForApproval } from './format';

export const NavigateContext = createContext<(path: string) => void>(() => undefined);

const STEP_LABELS: Record<string, string> = {
    merchant___run_query: 'Looking up store data',
    merchant___run_mutation: 'Making a change',
};

const IRREGULAR: Record<string, string> = { set: 'Setting', run: 'Running', get: 'Getting', cancel: 'Cancelling', stop: 'Stopping' };

function gerund(verb: string): string {
    const lower = verb.toLowerCase();
    if (IRREGULAR[lower]) return IRREGULAR[lower];
    const stem = /[^aeiou]e$/.test(lower) ? lower.slice(0, -1) : lower;
    return `${stem.charAt(0).toUpperCase()}${stem.slice(1)}ing`;
}

function operationLabel(tool: string, document: string | undefined): string | undefined {
    const field = rootFields(document)[0];
    if (!field) return undefined;
    const words = humanize(field);
    if (tool.endsWith('run_query')) return `Looking up ${words.toLowerCase()}`;
    const [verb, ...rest] = words.split(' ');
    return [gerund(verb), ...rest].join(' ');
}

function commandOf(input: unknown): string {
    const command = runInputOf(input).variables?.command;
    return typeof command === 'string' ? command : '';
}

const isCommand = (input: unknown) => rootFields(runInputOf(input).document)[0] === 'runStudioCommand';

const TOOLS = Object.keys(STEP_LABELS);

const RECIPE_TOOL = 'skills___load_skill';

const SHOWN = 8;

type Item = { id: string; [field: string]: unknown };

function itemsOf(value: unknown): { items: Item[]; total: number } {
    const list = value as { items?: Item[]; totalItems?: number } | null;
    const items = Array.isArray(list?.items) ? list.items : [];
    return { items, total: typeof list?.totalItems === 'number' ? list.totalItems : items.length };
}

function findTool(groups: Record<string, StreamGroup>, toolCallId: string | undefined): ToolCall | undefined {
    if (!toolCallId) return undefined;
    for (const group of Object.values(groups)) {
        const match = group.tools.find(tool => tool.toolUseId === toolCallId);
        if (match) return match;
    }
    return undefined;
}

function stepOf(tool: ToolCall): ToolCall {
    const { document, description } = runInputOf(tool.toolInput);
    return {
        ...tool,
        toolLabel: operationLabel(tool.toolName, document) ?? (tool.toolLabel || STEP_LABELS[tool.toolName]),
        toolInput: description || rootFields(document).map(humanize).join(', '),
    };
}

interface CommandOutcome {
    output?: string;
    summary?: string;
    exitCode?: number | null;
    screenshots?: Array<{ url?: unknown; file?: unknown }>;
}

function CommandStep({ step, input, result, done }: { step: ToolCall; input: unknown; result: unknown; done: boolean }) {
    const command = commandOf(input);
    const outcome = resultData(result)?.runStudioCommand as CommandOutcome | undefined;
    const error = resultError(result);
    const failed = !!error || (typeof outcome?.exitCode === 'number' && outcome.exitCode !== 0);
    // The MCP keeps each picture as a chat file (`file`) and replaces its data URL with a note; a real link is the fallback.
    const shots = (outcome?.screenshots ?? []).map(shot => shot.file ?? (typeof shot.url === 'string' && /^(https?:|data:|\/)/.test(shot.url) ? shot.url : undefined)).filter((file): file is string => typeof file === 'string');
    const output = error ?? outcome?.output;
    return (
        <>
            <ToolRow
                tool={{
                    ...step,
                    toolLabel: outcome?.summary || (done ? 'Ran a command' : 'Running a command'),
                    toolInput: command.split('\n')[0].slice(0, 160),
                    status: !done ? 'running' : failed ? 'error' : 'success',
                }}
            />
            {done && output && (
                <details className="my-1 rounded-md border text-xs">
                    <summary className="cursor-pointer px-2 py-1 text-muted-foreground">Output</summary>
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words px-2 py-1 font-mono">{output}</pre>
                </details>
            )}
            {shots.length > 0 && (
                <div className="my-1 flex gap-2 overflow-x-auto">
                    {shots.map(file => (
                        <a key={file} href={file} target="_blank" rel="noreferrer" className="shrink-0">
                            <img src={file} alt="Screenshot of the preview" className="h-40 rounded border object-cover object-top" />
                        </a>
                    ))}
                </div>
            )}
        </>
    );
}

function EntityLink({ path, children }: { path: string; children: ReactNode }) {
    const navigate = useContext(NavigateContext);
    return (
        <button type="button" className="min-w-0 truncate text-left font-medium hover:underline" onClick={() => navigate(path)}>
            {children}
        </button>
    );
}

function List({ children, more }: { children: ReactNode; more: number }) {
    return (
        <div className="my-2 overflow-hidden rounded-lg border text-sm">
            <ul className="divide-y">{children}</ul>
            {more > 0 && <p className="border-t px-3 py-1.5 text-xs text-muted-foreground">and {more} more</p>}
        </div>
    );
}

function Row({ children }: { children: ReactNode }) {
    return <li className="flex items-center justify-between gap-3 px-3 py-2">{children}</li>;
}

function Detail({ children }: { children: ReactNode }) {
    return <span className="shrink-0 text-xs text-muted-foreground">{children}</span>;
}

function Products({ value }: { value: unknown }) {
    const { items, total } = itemsOf(value);
    if (!items.length) return null;
    return (
        <List more={total - Math.min(items.length, SHOWN)}>
            {items.slice(0, SHOWN).map(item => (
                <Row key={item.id}>
                    <EntityLink path={`/products/${item.id}`}>{String(item.name ?? `Product ${item.id}`)}</EntityLink>
                    {item.enabled === false && <Detail>Disabled</Detail>}
                </Row>
            ))}
        </List>
    );
}

function Variants({ value, currency }: { value: unknown; currency?: string }) {
    const { items, total } = itemsOf(value);
    if (!items.length) return null;
    return (
        <List more={total - Math.min(items.length, SHOWN)}>
            {items.slice(0, SHOWN).map(item => (
                <Row key={item.id}>
                    <EntityLink path={`/product-variants/${item.id}`}>{String(item.name ?? item.sku ?? `Variant ${item.id}`)}</EntityLink>
                    <Detail>
                        {[
                            typeof item.price === 'number' ? formatMoney(item.price, String(item.currencyCode ?? currency ?? '')) : null,
                            typeof item.stockOnHand === 'number' ? `${item.stockOnHand} in stock` : null,
                        ]
                            .filter(Boolean)
                            .join(' · ')}
                    </Detail>
                </Row>
            ))}
        </List>
    );
}

function orderLine(item: Item): string {
    return [
        typeof item.state === 'string' ? humanize(item.state) : null,
        typeof item.totalWithTax === 'number' ? formatMoney(item.totalWithTax, String(item.currencyCode ?? '')) : null,
    ]
        .filter(Boolean)
        .join(' · ');
}

function Orders({ value }: { value: unknown }) {
    const { items, total } = itemsOf(value);
    if (!items.length) return null;
    return (
        <List more={total - Math.min(items.length, SHOWN)}>
            {items.slice(0, SHOWN).map(item => (
                <Row key={item.id}>
                    <EntityLink path={`/orders/${item.id}`}>Order {String(item.code ?? item.id)}</EntityLink>
                    <Detail>{orderLine(item)}</Detail>
                </Row>
            ))}
        </List>
    );
}

function Customers({ value }: { value: unknown }) {
    const { items, total } = itemsOf(value);
    if (!items.length) return null;
    return (
        <List more={total - Math.min(items.length, SHOWN)}>
            {items.slice(0, SHOWN).map(item => (
                <Row key={item.id}>
                    <EntityLink path={`/customers/${item.id}`}>
                        {[item.firstName, item.lastName].filter(Boolean).join(' ') || String(item.emailAddress ?? item.id)}
                    </EntityLink>
                    {typeof item.emailAddress === 'string' && <Detail>{item.emailAddress}</Detail>}
                </Row>
            ))}
        </List>
    );
}

function One({ value, field, currency }: { value: unknown; field: string; currency?: string }) {
    const item = value as Item | null;
    if (!item?.id) return null;
    if (field === 'product') {
        return (
            <div className="my-2 space-y-1 rounded-lg border p-3 text-sm">
                <EntityLink path={`/products/${item.id}`}>{String(item.name ?? `Product ${item.id}`)}</EntityLink>
                {Array.isArray(item.variants) && <Variants value={{ items: item.variants }} currency={currency} />}
            </div>
        );
    }
    if (field === 'order') {
        return (
            <div className="my-2 flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                <EntityLink path={`/orders/${item.id}`}>Order {String(item.code ?? item.id)}</EntityLink>
                <Detail>{orderLine(item)}</Detail>
            </div>
        );
    }
    if (field === 'productVariant') return <Variants value={{ items: [item] }} currency={currency} />;
    if (field === 'customer') return <Customers value={{ items: [item] }} />;
    return null;
}

const PICTURE_FIELDS = new Set(['generatePicture', 'editPicture']);

function picturesOf(value: unknown): string[] {
    return (Array.isArray(value) ? value : [value])
        .map(item => (item as { copy?: { file?: unknown } } | null)?.copy?.file)
        .filter((file): file is string => typeof file === 'string');
}

function Pictures({ files, field }: { files: string[]; field: string }) {
    return (
        <div className="my-1 flex gap-2 overflow-x-auto">
            {files.map(file => (
                <a key={file} href={file} target="_blank" rel="noreferrer" className="shrink-0">
                    <img
                        src={file}
                        alt={field === 'editPicture' ? 'The edited picture' : 'A picture the assistant made'}
                        className="h-40 rounded border bg-muted object-contain"
                    />
                </a>
            ))}
        </div>
    );
}

function SavedPicture({ value }: { value: unknown }) {
    const asset = value as { id?: unknown; name?: unknown; preview: string };
    return (
        <div className="my-2 flex items-center gap-3 rounded-lg border p-2 text-sm">
            <img src={`${asset.preview}?preset=thumb`} alt="" className="size-12 shrink-0 rounded bg-muted object-cover" />
            <EntityLink path={`/assets/${String(asset.id)}`}>{typeof asset.name === 'string' ? asset.name : 'The picture'}, in Assets</EntityLink>
        </div>
    );
}

function Outcome({ field, error }: { field: string; error?: string }) {
    return (
        <p className={`my-2 flex items-start gap-2 text-sm ${error ? 'text-destructive' : 'text-muted-foreground'}`}>
            {error ? <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
            <span>{error ? `Couldn't ${humanize(field).toLowerCase()}: ${error}` : field === 'updateStoreProfile' ? 'Store details updated' : `Done: ${humanize(field)}`}</span>
        </p>
    );
}

function ToolCard({ tool, input, result, done }: { tool: string; input: unknown; result: unknown; done: boolean }) {
    const { activeChannel } = useChannel();
    const field = rootFields(runInputOf(input).document)[0];
    const mutation = tool.endsWith('run_mutation');
    if (!field || !done || waitsForApproval(result)) return null;
    const error = resultError(result);
    if (mutation) {
        const value = Object.values(resultData(result) ?? {})[0];
        const files = error || !PICTURE_FIELDS.has(field) ? [] : picturesOf(value);
        if (files.length) return <Pictures files={files} field={field} />;
        if (!error && field === 'saveAssistantFileAsAsset' && typeof (value as { preview?: unknown } | null)?.preview === 'string') {
            return <SavedPicture value={value} />;
        }
        return error || resultData(result) ? <Outcome field={field} error={error} /> : null;
    }
    if (error) return null;
    const value = Object.values(resultData(result) ?? {})[0];
    const currency = activeChannel?.defaultCurrencyCode;
    if (field === 'products') return <Products value={value} />;
    if (field === 'productVariants') return <Variants value={value} currency={currency} />;
    if (field === 'orders') return <Orders value={value} />;
    if (field === 'customers') return <Customers value={value} />;
    return <One value={value} field={field} currency={currency} />;
}

function ChatToolCard({ tool, toolCallId, input, result, done }: { tool: string; toolCallId?: string; input: unknown; result: unknown; done: boolean }) {
    const { groups } = useActivity();
    // kaboo-react 0.12+ draws the approval itself (KabooInterruptHandler); the card waits for it.
    const interrupt = waitsForApproval(result);
    const step: ToolCall = findTool(groups, toolCallId) ?? {
        toolUseId: toolCallId ?? tool,
        toolName: tool,
        toolInput: input,
        toolResult: typeof result === 'string' ? result : undefined,
        status: done ? 'success' : 'running',
    };
    if (isCommand(input) && !interrupt) {
        return (
            <div className="kaboo-inline-tool">
                <CommandStep step={step} input={input} result={result} done={done} />
            </div>
        );
    }
    return (
        <div className="kaboo-inline-tool">
            <ToolRow tool={stepOf(step)} />
            {!interrupt && <ToolCard tool={tool} input={input} result={result} done={done} />}
        </div>
    );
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

function recipeOf(input: unknown, result: unknown): { title: string; description?: string } {
    const name = (input as { name?: unknown } | null)?.name;
    const fallback = { title: typeof name === 'string' ? name : 'a recipe' };
    try {
        const body = typeof result === 'string' ? JSON.parse(result) : result;
        const skill = (body as { skill?: { title?: unknown; description?: unknown } } | null)?.skill;
        return typeof skill?.title === 'string'
            ? { title: skill.title, description: typeof skill.description === 'string' ? skill.description : undefined }
            : fallback;
    } catch {
        return fallback;
    }
}

function RecipeStep({ toolCallId, input, result, done }: { toolCallId?: string; input: unknown; result: unknown; done: boolean }) {
    const { groups } = useActivity();
    const fromActivity = findTool(groups, toolCallId);
    const raw = fromActivity?.toolResult ?? (typeof result === 'string' ? result : undefined);
    const recipe = recipeOf(input, result);
    return (
        <div className="kaboo-inline-tool">
            <ToolRow
                tool={{
                    toolUseId: toolCallId ?? RECIPE_TOOL,
                    toolName: RECIPE_TOOL,
                    toolLabel: fromActivity?.toolLabel || 'Reading a recipe',
                    toolInput: recipe.title,
                    toolResult: recipe.description ?? raw,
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

function useMerchantToolCard(name: string) {
    useRenderTool(
        {
            name,
            parameters: anyParameters,
            render: ({ status, parameters, result, toolCallId }) => (
                <ChatToolCard tool={name} toolCallId={toolCallId} input={parameters} result={result} done={status === 'complete'} />
            ),
        },
        [],
    );
}

export function MerchantToolCards() {
    useMerchantToolCard('merchant___run_query');
    useMerchantToolCard('merchant___run_mutation');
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
    useRenderTool(
        {
            name: RECIPE_TOOL,
            parameters: anyParameters,
            render: ({ status, parameters, result, toolCallId }) => (
                <RecipeStep toolCallId={toolCallId} input={parameters} result={result} done={status === 'complete'} />
            ),
        },
        [],
    );
    return null;
}

function TimelineCard({ tool }: ToolRendererProps) {
    if (isCommand(tool.toolInput)) return <CommandStep step={tool} input={tool.toolInput} result={tool.toolResult} done={tool.status !== 'running'} />;
    return (
        <>
            <ToolRow tool={stepOf(tool)} />
            <ToolCard tool={tool.toolName} input={tool.toolInput} result={tool.toolResult} done={tool.status !== 'running'} />
        </>
    );
}

export const merchantToolRenderers: ToolRenderers = Object.fromEntries(TOOLS.map(name => [name, TimelineCard]));
