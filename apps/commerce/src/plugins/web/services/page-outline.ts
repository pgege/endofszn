import type { Page } from 'playwright-core';

/**
 * What a page shows, as an agent can act on it: Playwright's accessibility snapshot (the "ai" mode, with refs and
 * boxes) parsed into headings, links, buttons and fields, each with a ref such as e12. Modelled on the old studio's
 * page outline, without the studio's source mapping.
 */

export interface OutlineNode {
    ref: string;
    role: string;
    name: string;
    depth: number;
    box: { x: number; y: number; width: number; height: number } | null;
    level: number | null;
    states: string[];
    url: string | null;
    text: string | null;
}

export interface Outline {
    nodes: OutlineNode[];
    viewport: { width: number; height: number };
    modal: boolean;
}

/** What a session keeps of the last outline, to find the same element again after the page or connection changes. */
export type RememberedNode = Pick<OutlineNode, 'ref' | 'role' | 'name'>;

const KEEP = new Set([
    'heading',
    'link',
    'button',
    'textbox',
    'searchbox',
    'combobox',
    'listbox',
    'option',
    'checkbox',
    'radio',
    'switch',
    'slider',
    'spinbutton',
    'tab',
    'menuitem',
    'dialog',
    'alertdialog',
    'alert',
    'navigation',
    'banner',
    'main',
    'contentinfo',
    'form',
    'search',
]);
const NAMED_ONLY = new Set(['img', 'region', 'article', 'figure', 'table']);
export const INTERACTIVE = new Set(['link', 'button', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'option']);
const LINE = /^(\s*)- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?(.*?)(?::\s(.*))?$/;
const MAX_LINES = 150;

export function parseSnapshot(snapshot: string, pageUrl: string): OutlineNode[] {
    const nodes: OutlineNode[] = [];
    let pendingLink: OutlineNode | null = null;
    for (const raw of snapshot.split('\n')) {
        const urlLine = raw.match(/^\s*- \/url: (.*)$/);
        if (urlLine && pendingLink) {
            const value = urlLine[1].replace(/^"|"$/g, '');
            try {
                pendingLink.url = new URL(value, pageUrl).toString();
            } catch {
                pendingLink.url = value;
            }
            continue;
        }
        const match = raw.match(LINE);
        if (!match) continue;
        const [, indent, role, quoted, attributes, trailing] = match;
        const ref = attributes.match(/\[ref=(e\d+)\]/)?.[1];
        if (!ref) continue;
        const box = attributes.match(/\[box=(-?\d+),(-?\d+),(\d+),(\d+)\]/);
        const node: OutlineNode = {
            ref,
            role,
            name: (quoted ?? '').replace(/\\"/g, '"'),
            depth: indent.length / 2,
            box: box ? { x: Number(box[1]), y: Number(box[2]), width: Number(box[3]), height: Number(box[4]) } : null,
            level: Number(attributes.match(/\[level=(\d+)\]/)?.[1]) || null,
            states: [...attributes.matchAll(/\[(checked|disabled|expanded|pressed|selected)(?:=(\w+))?\]/g)].map(state =>
                state[2] && state[2] !== 'true' ? `${state[1]}=${state[2]}` : state[1],
            ),
            url: null,
            text: trailing ? trailing.replace(/^"|"$/g, '') : null,
        };
        nodes.push(node);
        pendingLink = role === 'link' ? node : null;
    }
    return nodes;
}

export function kept(node: OutlineNode): boolean {
    if (KEEP.has(node.role)) return true;
    return NAMED_ONLY.has(node.role) && !!node.name;
}

export function describe(node: Pick<OutlineNode, 'role' | 'name' | 'level' | 'states' | 'url'>): string {
    const name = node.name ? ` "${node.name.length > 80 ? `${node.name.slice(0, 77)}…` : node.name}"` : INTERACTIVE.has(node.role) ? ' (no name)' : '';
    const level = node.level && node.role === 'heading' ? ` h${node.level}` : '';
    const states = node.states.length ? ` [${node.states.join(', ')}]` : '';
    const url = node.url && node.role === 'link' ? ` → ${node.url}` : '';
    return `${node.role}${level}${name}${states}${url}`;
}

/** The outline as text: everything on the screen first, then what's below, cut at MAX_LINES. */
export function formatOutline(outline: Outline): string {
    const shown = outline.nodes.filter(kept);
    const lines: string[] = [];
    if (outline.modal) lines.push('(a dialog is open: only it is shown, as a screen reader would)');
    let folded = false;
    let below = 0;
    for (const node of shown) {
        const offScreen = !!node.box && node.box.y >= outline.viewport.height;
        if (offScreen && !folded) {
            lines.push('--- end of the screen ---');
            folded = true;
        }
        if (lines.length >= MAX_LINES) {
            below++;
            continue;
        }
        lines.push(`${node.ref} ${describe(node)}`);
    }
    if (below) lines.push(`(${below} more further down: scroll, or use browser_read for the text)`);
    if (!shown.length) lines.push('(nothing readable on the page yet: it may still be loading, or be one big picture; take a look)');
    return lines.join('\n');
}

/** What changed between two outlines, in a few lines. */
export function outlineChanges(before: RememberedNode[] | null, after: Outline): string[] {
    if (!before) return [];
    const key = (node: RememberedNode) => `${node.role}|${node.name}`;
    const previous = new Set(before.map(key));
    const next = new Set(after.nodes.filter(kept).map(key));
    const added = after.nodes.filter(kept).filter(node => !previous.has(key(node)));
    const removed = before.filter(node => !next.has(key(node)));
    const changes: string[] = [];
    const dialogs = added.filter(node => ['dialog', 'alertdialog', 'alert'].includes(node.role));
    for (const node of dialogs.slice(0, 3)) changes.push(`${describe(node)} opened`);
    const plain = added.filter(node => !dialogs.includes(node));
    if (plain.length) changes.push(`new: ${plain.slice(0, 8).map(node => `${node.ref} ${describe(node)}`).join('; ')}${plain.length > 8 ? ` and ${plain.length - 8} more` : ''}`);
    if (removed.length) changes.push(`gone: ${removed.slice(0, 8).map(node => `${node.role} "${node.name}"`).join('; ')}${removed.length > 8 ? ` and ${removed.length - 8} more` : ''}`);
    return changes;
}

export function remember(outline: Outline): RememberedNode[] {
    return outline.nodes.filter(kept).map(({ ref, role, name }) => ({ ref, role, name }));
}

/**
 * Finds the element the agent means by a ref from the last outline in a fresh one. Refs are renumbered when the page
 * changes or the browser is reconnected, so the element is matched by role and name (and which of the same it was).
 */
export function findAgain(ref: string, previous: RememberedNode[] | null, fresh: Outline): OutlineNode | null {
    const seen = previous?.find(node => node.ref === ref);
    if (!seen) return fresh.nodes.find(node => node.ref === ref) ?? null;
    const same = (node: RememberedNode) => node.role === seen.role && node.name === seen.name;
    const index = previous!.filter(same).findIndex(node => node.ref === ref);
    const matches = fresh.nodes.filter(kept).filter(same);
    return matches[index] ?? (matches.length === 1 ? matches[0] : null);
}

export async function captureOutline(page: Page): Promise<Outline> {
    const modal = page.locator('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"]').first();
    const isModal = (await modal.count().catch(() => 0)) > 0 && (await modal.isVisible().catch(() => false));
    const snapshot = isModal
        ? await modal.ariaSnapshot({ mode: 'ai', boxes: true })
        : await page.ariaSnapshot({ mode: 'ai', boxes: true });
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    return { nodes: parseSnapshot(snapshot, page.url()), viewport, modal: isModal };
}
