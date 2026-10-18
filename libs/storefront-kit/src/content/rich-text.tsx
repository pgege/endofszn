import { createElement, type ReactNode } from 'react';

const BLOCK = new Set(['p', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'blockquote']);
const INLINE = new Set(['strong', 'b', 'em', 'i', 'u', 'a', 'br']);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', '#39': "'" };

type Node = { tag: string; attrs: Record<string, string>; children: Array<Node | string> };

function decode(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+|#39);/gi, (match, code: string) => {
    if (ENTITIES[code]) return ENTITIES[code];
    if (code.startsWith('#x')) return String.fromCodePoint(parseInt(code.slice(2), 16));
    if (code.startsWith('#')) return String.fromCodePoint(Number(code.slice(1)));
    return match;
  });
}

function safeHref(href: string | undefined): string | undefined {
  if (!href) return undefined;
  const value = decode(href).trim();
  return /^(https?:|mailto:|\/(?!\/)|#)/i.test(value) ? value : undefined;
}

export function parseRichText(html: string): Node {
  const root: Node = { tag: 'root', attrs: {}, children: [] };
  const stack: Node[] = [root];
  const pattern = /<\/?([a-z][a-z0-9]*)([^>]*)>|([^<]+)/gi;
  for (const match of html.matchAll(pattern)) {
    const [whole, rawTag, rawAttrs, text] = match;
    const current = stack[stack.length - 1];
    if (text !== undefined) {
      current.children.push(decode(text));
      continue;
    }
    const lower = rawTag.toLowerCase();
    const tag = lower === 'b' ? 'strong' : lower === 'i' ? 'em' : lower;
    if (!BLOCK.has(tag) && !INLINE.has(tag)) continue;
    if (whole.startsWith('</')) {
      const index = stack.map(node => node.tag).lastIndexOf(tag);
      if (index > 0) stack.length = index;
      continue;
    }
    const href = tag === 'a' ? safeHref(/href\s*=\s*"([^"]*)"|href\s*=\s*'([^']*)'/i.exec(rawAttrs)?.slice(1).find(Boolean)) : undefined;
    const node: Node = { tag, attrs: href ? { href } : {}, children: [] };
    current.children.push(node);
    if (tag !== 'br' && !whole.endsWith('/>')) stack.push(node);
  }
  return root;
}

function toReact(node: Node | string, key: number): ReactNode {
  if (typeof node === 'string') return node;
  const children = node.children.map(toReact);
  if (node.tag === 'br') return createElement('br', { key });
  if (node.tag === 'a') return createElement(node.attrs.href ? 'a' : 'span', { key, ...(node.attrs.href ? { href: node.attrs.href } : {}) }, ...children);
  return createElement(node.tag, { key }, ...children);
}

export function RichText({ html, className }: { html: string; className?: string }) {
  const root = parseRichText(html);
  const hasBlocks = root.children.some(child => typeof child !== 'string' && BLOCK.has(child.tag));
  const children = root.children.map(toReact);
  return hasBlocks ? <div className={className}>{children}</div> : <p className={className}>{children}</p>;
}

export function plainText(html: string): string {
  return decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}
