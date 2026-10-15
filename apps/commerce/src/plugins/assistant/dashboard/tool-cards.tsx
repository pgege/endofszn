import { useRenderTool } from '@copilotkit/react-core/v2';
import {
    type StreamGroup,
    type ToolCall,
    type ToolRendererProps,
    type ToolRenderers,
    ToolRow,
    useActivity,
    useInterruptBridge,
    useInterruptFor,
    useInterruptRenderer,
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
        toolLabel: tool.toolLabel || STEP_LABELS[tool.toolName],
        toolInput: description || rootFields(document).map(humanize).join(', '),
    };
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
    if (mutation) return error || resultData(result) ? <Outcome field={field} error={error} /> : null;
    if (error) return null;
    const value = Object.values(resultData(result) ?? {})[0];
    const currency = activeChannel?.defaultCurrencyCode;
    if (field === 'products') return <Products value={value} />;
    if (field === 'productVariants') return <Variants value={value} currency={currency} />;
    if (field === 'orders') return <Orders value={value} />;
    if (field === 'customers') return <Customers value={value} />;
    return <One value={value} field={field} currency={currency} />;
}

function InlineGate({ toolCallId }: { toolCallId?: string }) {
    const interrupt = useInterruptFor(toolCallId);
    const { answered } = useInterruptBridge();
    const Renderer = useInterruptRenderer(interrupt?.reason.type ?? 'approval');
    if (!interrupt) return null;
    if (answered.has(interrupt.id)) return <p className="my-2 text-sm text-muted-foreground">Answer sent</p>;
    return <Renderer reason={interrupt.reason} toolCallId={interrupt.toolCallId} onResolve={interrupt.onResolve} onCancel={interrupt.onCancel} />;
}

function ChatToolCard({ tool, toolCallId, input, result, done }: { tool: string; toolCallId?: string; input: unknown; result: unknown; done: boolean }) {
    const { groups } = useActivity();
    const interrupt = useInterruptFor(toolCallId);
    const step: ToolCall = findTool(groups, toolCallId) ?? {
        toolUseId: toolCallId ?? tool,
        toolName: tool,
        toolInput: input,
        toolResult: typeof result === 'string' ? result : undefined,
        status: done ? 'success' : 'running',
    };
    return (
        <div className="kaboo-inline-tool">
            <ToolRow tool={stepOf(step)} />
            {!interrupt && <ToolCard tool={tool} input={input} result={result} done={done} />}
            <InlineGate toolCallId={toolCallId} />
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
    return (
        <>
            <ToolRow tool={stepOf(tool)} />
            <ToolCard tool={tool.toolName} input={tool.toolInput} result={tool.toolResult} done={tool.status !== 'running'} />
        </>
    );
}

export const merchantToolRenderers: ToolRenderers = Object.fromEntries(TOOLS.map(name => [name, TimelineCard]));
